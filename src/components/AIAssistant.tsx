import React, { useState, useEffect, useRef } from 'react';
import {
  Box,
  Card,
  CardContent,
  Typography,
  TextField,
  Button,
  MenuItem,
  Paper,
  CircularProgress,
  Alert,
  InputAdornment,
  IconButton,
  Tooltip,
} from '@mui/material';
import { Send as SendIcon, SmartToy as AiIcon, Person as PersonIcon, DeleteSweep as ClearIcon } from '@mui/icons-material';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import api from '../services/api';
import { streamAiReply } from '../services/ai';
import useAuthStore from '../store/useAuthStore';
import { AI_QUESTION_LIMIT, recentChatHistory, type AiChatTurn } from '../../server/src/utils/chat-history';

interface AiModelOption {
  id: string;
  name: string;
  model: string;
}

interface ChatMsg {
  role: 'user' | 'assistant';
  content: string;
  error?: boolean;
  notice?: string;
}

const welcomeMessage: ChatMsg = {
  role: 'assistant',
  content: '你好！我是 AI 资产助手，可以帮你查询资产。例如：\n\n- 查一下张三名下有哪些设备\n- 各种状态的资产有多少\n- `MC-IT2604001` 的型号、详细位置及有线、无线和 BMC MAC 是什么？\n- 查一下 MAC `B0-47-E9-4B-26-65` 对应的资产',
};

const markdownComponents: Components = {
  a: ({ node: _node, href, children, ...props }) => href
    ? <a {...props} href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    : <span>{children}</span>,
  table: ({ node: _node, ...props }) => (
    <Box sx={{ overflowX: 'auto', my: 1 }}><table {...props} /></Box>
  ),
};

const AssistantMarkdown = React.memo(function AssistantMarkdown({ content }: { content: string }) {
  return (
    <Box sx={{
      typography: 'body2',
      whiteSpace: 'normal',
      overflowWrap: 'anywhere',
      '& > :first-child': { mt: 0 },
      '& > :last-child': { mb: 0 },
      '& p': { my: 1, whiteSpace: 'pre-line' },
      '& h1, & h2, & h3, & h4, & h5, & h6': { my: 1, fontSize: '1rem', fontWeight: 700 },
      '& ul, & ol': { my: 0.75, pl: 3 },
      '& li + li': { mt: 0.25 },
      '& blockquote': { my: 1, mx: 0, pl: 1.5, borderLeft: '3px solid', borderColor: 'divider', color: 'text.secondary' },
      '& a': { color: 'primary.main' },
      '& code': { fontFamily: 'monospace', bgcolor: 'action.hover', borderRadius: 0.5, px: 0.5 },
      '& pre': { my: 1, p: 1.25, bgcolor: 'action.hover', borderRadius: 1, overflowX: 'auto', whiteSpace: 'pre' },
      '& pre code': { bgcolor: 'transparent', p: 0 },
      '& table': { borderCollapse: 'collapse', minWidth: '100%' },
      '& th, & td': { border: '1px solid', borderColor: 'divider', py: 0.5, px: 1 },
      '& th': { bgcolor: 'action.hover' },
    }}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents} skipHtml disallowedElements={['img']}>
        {content}
      </ReactMarkdown>
    </Box>
  );
});

function loadStoredChat(storageKey: string): { messages: ChatMsg[]; modelId: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
    if (Array.isArray(saved.messages)) {
      return {
        messages: saved.messages.filter((msg: unknown): msg is ChatMsg => {
          const entry = msg as Partial<ChatMsg> | null;
          return !!entry && (entry.role === 'user' || entry.role === 'assistant') && typeof entry.content === 'string'
            && (!!entry.content || typeof entry.notice === 'string');
        }),
        modelId: typeof saved.modelId === 'string' ? saved.modelId : '',
      };
    }
  } catch { /* 忽略损坏的本地数据 */ }
  return { messages: [], modelId: '' };
}

function saveStoredChat(storageKey: string, messages: ChatMsg[], modelId: string): void {
  try {
    // 本地展示可以比每次发送给模型的追问上下文保留更多消息。
    localStorage.setItem(storageKey, JSON.stringify({ messages: messages.slice(-120), modelId }));
  } catch { /* 存储满时静默忽略 */ }
}

function completedHistory(messages: ChatMsg[]): AiChatTurn[] {
  const turns: AiChatTurn[] = [];
  for (let index = 1; index < messages.length; index++) {
    const question = messages[index - 1];
    const answer = messages[index];
    if (question.role === 'user' && answer.role === 'assistant' && answer.content && !answer.notice && !answer.error) {
      turns.push({ question: question.content, answer: answer.content });
    }
  }
  return recentChatHistory(turns) ?? [];
}

interface AiAssistantProps {
  globalSearch: string;
}

/** AI 资产助手：通过对话查询资产信息（仅管理员及以上可用） */
const AIAssistant: React.FC<AiAssistantProps> = () => {
  const currentUser = useAuthStore((s) => s.currentUser);
  const canUse = currentUser?.role === 'super_admin' || currentUser?.role === 'admin';
  const storageKey = currentUser ? `ai-assistant-chat-v2:${currentUser.id}` : '';
  const [models, setModels] = useState<AiModelOption[]>([]);
  const [stored] = useState(() => loadStoredChat(storageKey));
  const [messages, setMessages] = useState<ChatMsg[]>(() => stored.messages.length ? stored.messages : [welcomeMessage]);
  const [modelId, setModelId] = useState<string>(stored.modelId);
  const [input, setInput] = useState<string>('');
  const [sending, setSending] = useState<boolean>(false);
  const [draftReply, setDraftReply] = useState('');
  const activeRequest = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const followReply = useRef(true);
  // 对话与模型选择持久化（切换页面/刷新不丢失）
  useEffect(() => {
    if (storageKey && canUse) saveStoredChat(storageKey, messages, modelId);
  }, [storageKey, canUse, messages, modelId]);

  useEffect(() => {
    if (!canUse) return;
    const controller = new AbortController();
    api.get('/ai/models/enabled', { signal: controller.signal }).then((res) => {
      const list: AiModelOption[] = res.data.data || [];
      setModels(list);
      // 优先使用持久化的选择，仅当其无效时回退到第一个可用模型
      setModelId((prev) => (prev && list.some((m) => m.id === prev) ? prev : list[0]?.id || ''));
    }).catch(() => { if (!controller.signal.aborted) setModels([]); });
    return () => {
      controller.abort();
      const request = activeRequest.current;
      activeRequest.current = null;
      request?.abort();
    };
  }, [canUse]);

  useEffect(() => {
    const container = scrollRef.current;
    if (container && followReply.current) container.scrollTop = container.scrollHeight;
  }, [messages, draftReply, sending]);

  const send = async () => {
    const text = input.trim();
    if (!text || activeRequest.current || !modelId) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    const history = completedHistory(messages);
    followReply.current = true;
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: text }]);
    setDraftReply('');
    setSending(true);
    let answer = '';
    let notice: string | undefined;
    let failed = false;
    let frame: number | undefined;
    try {
      await streamAiReply({ message: text, modelId, history }, controller.signal, (delta) => {
        answer += delta;
        if (frame === undefined && activeRequest.current === controller) {
          frame = requestAnimationFrame(() => {
            frame = undefined;
            if (activeRequest.current === controller) setDraftReply(answer);
          });
        }
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        notice = err instanceof Error ? err.message : 'AI 请求失败，请重试';
        failed = true;
      }
    } finally {
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        if (controller.signal.aborted) notice = '已停止生成';
        setMessages((prev) => [...prev, {
          role: 'assistant', content: answer || (notice ? '' : '（空回复）'), notice, error: failed,
        }]);
        setDraftReply('');
        setSending(false);
        inputRef.current?.focus({ preventScroll: true });
      }
    }
  };

  if (!canUse) {
    return (
      <Alert severity="error">
        <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 0.5 }}>无权使用</Typography>
        AI 助手仅对超级管理员和管理员开放，请联系管理员。
      </Alert>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 480 }}>
      {/* 工具栏 */}
      <Card elevation={0} sx={{ border: '1px solid #e8eaed', borderRadius: 2, mb: 2 }}>
        <CardContent sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', py: 1.5, '&:last-child': { pb: 1.5 }, gap: 1, flexWrap: 'wrap' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <AiIcon color="primary" />
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>AI 资产助手</Typography>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <TextField
              select
              size="small"
              label="使用的模型"
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              disabled={models.length === 0 || sending}
              sx={{ minWidth: 220 }}
            >
              {models.map((m) => (
                <MenuItem key={m.id} value={m.id}>{m.name}（{m.model}）</MenuItem>
              ))}
            </TextField>
            <Tooltip title="清空对话记录">
              <IconButton
                disabled={sending}
                onClick={() => {
                  if (messages.length <= 1 || window.confirm('确定要清空当前对话记录吗？')) {
                    setMessages([welcomeMessage]);
                    saveStoredChat(storageKey, [welcomeMessage], modelId);
                  }
                }}
              >
                <ClearIcon />
              </IconButton>
            </Tooltip>
          </Box>
        </CardContent>
      </Card>

      {models.length === 0 ? (
        <Alert severity="warning">暂无可用的 AI 模型，请联系管理员在「系统设置 → AI 模型配置」中添加</Alert>
      ) : (
        <>
          {/* 对话区域 */}
          <Card elevation={0} sx={{ border: '1px solid #e8eaed', borderRadius: 2, flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <Box ref={scrollRef} onScroll={(event) => {
              const el = event.currentTarget;
              followReply.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
            }} sx={{ flex: 1, overflowY: 'auto', p: 2, display: 'flex', flexDirection: 'column', gap: 1.5, bgcolor: '#fafbfc', borderRadius: '0 0 8px 8px' }}>
              {[...messages, ...(draftReply ? [{ role: 'assistant', content: draftReply } as ChatMsg] : [])].map((msg, i) => (
                <Box key={i} sx={{ display: 'flex', justifyContent: msg.role === 'user' ? 'flex-end' : 'flex-start' }}>
                  <Paper
                    elevation={0}
                    sx={{
                      maxWidth: { xs: '100%', sm: '85%' },
                      minWidth: 0,
                      px: 2, py: 1.25,
                      borderRadius: 2,
                      bgcolor: msg.error ? '#fce8e6' : msg.role === 'user' ? '#e8f0fe' : '#ffffff',
                      border: msg.error ? '1px solid #f6aea9' : '1px solid #e8eaed',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 0.5 }}>
                      {msg.role === 'assistant' ? <AiIcon sx={{ fontSize: 15, color: '#1a73e8' }} /> : <PersonIcon sx={{ fontSize: 15, color: '#5f6368' }} />}
                      <Typography variant="caption" color="text.secondary">{msg.role === 'user' ? '我' : 'AI 助手'}</Typography>
                    </Box>
                    {msg.role === 'assistant' && msg.content
                      ? <AssistantMarkdown content={msg.content} />
                      : <Typography variant="body2">{msg.content}</Typography>}
                    {msg.notice && <Typography variant="body2" color={msg.error ? 'error.main' : 'text.secondary'} sx={{ mt: 0.5 }}>{msg.notice}</Typography>}
                  </Paper>
                </Box>
              ))}
              {sending && !draftReply && (
                <Box sx={{ display: 'flex', justifyContent: 'flex-start' }}>
                  <Paper elevation={0} sx={{ px: 2, py: 1.5, borderRadius: 2, border: '1px solid #e8eaed', bgcolor: '#fff' }}>
                    <CircularProgress size={16} /> <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>AI 正在查询资产数据…</Typography>
                  </Paper>
                </Box>
              )}
            </Box>
          </Card>

          {/* 输入区域 */}
          <Card elevation={0} sx={{ border: '1px solid #e8eaed', borderRadius: 2, mt: 2 }}>
            <CardContent sx={{ display: 'flex', gap: 1, alignItems: 'flex-end', py: 1.5, '&:last-child': { pb: 1.5 } }}>
              <TextField
                fullWidth
                multiline
                minRows={2}
                maxRows={6}
                placeholder={messages.some((msg) => msg.role === 'user') ? '继续提问，例如：它的无线 MAC 是什么？' : '输入问题，例如：MC-IT2604001 的型号、有线和无线 MAC 是什么？'}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
                }}
                inputRef={inputRef}
                inputProps={{ maxLength: AI_QUESTION_LIMIT }}
                size="small"
                InputProps={{ endAdornment: <InputAdornment position="end"><Typography variant="caption" color="text.disabled">Enter 发送 / Shift+Enter 换行</Typography></InputAdornment> }}
              />
              {sending
                ? <Button variant="outlined" onClick={() => activeRequest.current?.abort()} sx={{ height: 40, whiteSpace: 'nowrap' }}>停止生成</Button>
                : <Button variant="contained" endIcon={<SendIcon />} onClick={send} disabled={!input.trim() || !modelId}
                  sx={{ textTransform: 'none', height: 40, whiteSpace: 'nowrap' }}>发送</Button>}
            </CardContent>
          </Card>
        </>
      )}
    </Box>
  );
};

export default AIAssistant;
