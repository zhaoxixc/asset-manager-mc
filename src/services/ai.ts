import { isAxiosError } from 'axios';
import api from './api';
import { readEventStream } from '../../server/src/utils/event-stream';
import type { AiChatTurn } from '../../server/src/utils/chat-history';

export async function streamAiReply(
  request: { message: string; modelId: string; history: AiChatTurn[] },
  signal: AbortSignal,
  onDelta: (text: string) => void,
): Promise<void> {
  try {
    const { data, headers } = await api.post<ReadableStream<Uint8Array>>('/ai/chat', { ...request, stream: true }, {
      adapter: 'fetch', responseType: 'stream', timeout: 0, signal,
      headers: { Accept: 'text/event-stream' },
    });
    if (!String(headers['content-type']).includes('text/event-stream')) {
      const response = await new Response(data).json();
      if (typeof response.data?.answer !== 'string') throw new Error(response.message || 'AI 返回了无效回复');
      onDelta(response.data.answer);
      return;
    }
    for await (const message of readEventStream(data)) {
      const payload = JSON.parse(message.data);
      if (message.event === 'delta' && typeof payload.text === 'string') onDelta(payload.text);
      if (message.event === 'error') throw new Error(payload.message || 'AI 请求失败');
      if (message.event === 'done') return;
    }
    throw new Error('连接已断开，回复未完成');
  } catch (err) {
    if (!signal.aborted && isAxiosError(err)) {
      const body = err.response?.data;
      const payload = body instanceof ReadableStream ? await new Response(body).json().catch(() => null) : body;
      throw new Error(payload?.message || 'AI 请求失败，请重试');
    }
    throw err;
  }
}
