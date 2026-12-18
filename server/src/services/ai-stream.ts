import { readEventStream } from '../utils/event-stream.js';

export interface ToolCall {
  id: string;
  type: string;
  function: { name: string; arguments: string };
}

export interface AnthropicBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  thinking?: string;
  signature?: string;
}

type Emit = (text: string) => void;

export async function readOpenAIStream(body: ReadableStream<Uint8Array>, emit: Emit) {
  let content = '';
  let finished = false;
  const tools = new Map<number, ToolCall>();
  for await (const { data } of readEventStream(body)) {
    if (data === '[DONE]') {
      finished = true;
      break;
    }
    const frame = JSON.parse(data);
    if (frame.error) throw new Error(frame.error.message || 'AI 模型返回流式错误');
    const choice = frame.choices?.[0];
    const delta = choice?.delta;
    if (typeof delta?.content === 'string' && delta.content) {
      content += delta.content;
      emit(delta.content);
    }
    for (const part of delta?.tool_calls ?? []) {
      const index = part.index ?? 0;
      const tool = tools.get(index) ?? { id: '', type: 'function', function: { name: '', arguments: '' } };
      tool.id += part.id ?? '';
      tool.function.name += part.function?.name ?? '';
      tool.function.arguments += part.function?.arguments ?? '';
      tools.set(index, tool);
    }
    if (choice?.finish_reason) finished = true;
  }
  if (!finished) throw new Error('模型连接中断，回复未完成');
  const calls = [...tools].sort(([a], [b]) => a - b).map(([, tool]) => tool);
  if (calls.some((tool) => !tool.id || !tool.function.name)) throw new Error('模型返回了不完整的工具调用');
  return { role: 'assistant' as const, content, ...(calls.length ? { tool_calls: calls } : {}) };
}

export async function readAnthropicStream(body: ReadableStream<Uint8Array>, emit: Emit) {
  const blocks = new Map<number, { block: AnthropicBlock; arguments: string }>();
  let finished = false;
  for await (const { data } of readEventStream(body)) {
    const frame = JSON.parse(data);
    if (frame.type === 'error') throw new Error(frame.error?.message || 'AI 模型返回流式错误');
    if (frame.type === 'message_stop') {
      finished = true;
      break;
    }
    if (frame.type === 'content_block_start') {
      const block: AnthropicBlock = frame.content_block;
      blocks.set(frame.index, { block, arguments: '' });
      if (block.type === 'text' && block.text) emit(block.text);
    }
    if (frame.type !== 'content_block_delta') continue;
    const entry = blocks.get(frame.index);
    if (!entry) continue;
    const { block } = entry;
    const delta = frame.delta;
    if (delta.type === 'text_delta') {
      block.text = (block.text ?? '') + delta.text;
      emit(delta.text);
    } else if (delta.type === 'input_json_delta') {
      entry.arguments += delta.partial_json;
    } else if (delta.type === 'thinking_delta') {
      block.thinking = (block.thinking ?? '') + delta.thinking;
    } else if (delta.type === 'signature_delta') {
      block.signature = (block.signature ?? '') + delta.signature;
    }
  }
  if (!finished) throw new Error('模型连接中断，回复未完成');
  return [...blocks].sort(([a], [b]) => a - b).map(([, entry]) => {
    if (entry.block.type === 'tool_use' && entry.arguments) entry.block.input = JSON.parse(entry.arguments);
    return entry.block;
  });
}
