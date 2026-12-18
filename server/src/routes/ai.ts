import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import dayjs from 'dayjs';
import { Database } from '../database/index.js';
import { AiService, AiModelConfig } from '../services/ai.service.js';
import { AuditLogService } from '../services/audit-log.service.js';
import { auditRequest } from '../utils/audit-request.js';
import { authMiddleware } from '../middleware/auth.js';
import { roleMiddleware } from '../middleware/role.js';
import { success, error } from '../utils/response.js';
import { AI_QUESTION_LIMIT, recentChatHistory } from '../utils/chat-history.js';

export function createAiRouter(db: Database): Router {
  const router = Router();
  const aiService = new AiService(db);
  const audit = new AuditLogService(db);

  router.use(authMiddleware);

  /** GET /api/ai/models/enabled - 已启用的模型列表（仅管理员及以上，用于对话时选择） */
  router.get('/models/enabled', roleMiddleware(['super_admin', 'admin']), (_req: Request, res: Response) => {
    const rows = db.all('SELECT id, name, model FROM ai_models WHERE enabled = 1 ORDER BY created_at ASC');
    res.json(success(rows));
  });

  // 以下模型配置管理仅超级管理员
  router.use('/models', roleMiddleware(['super_admin']));

  /** GET /api/ai/models - 模型配置列表（API Key 不回显） */
  router.get('/models', (_req: Request, res: Response) => {
    const rows = db.all('SELECT * FROM ai_models ORDER BY created_at ASC');
    const list = rows.map((r) => {
      const key = String(r.api_key || '');
      return {
        id: r.id, name: r.name, baseUrl: r.base_url, model: r.model,
        apiFormat: r.api_format === 'anthropic' ? 'anthropic' : 'openai',
        enabled: !!r.enabled, hasApiKey: !!key,
        apiKeyMasked: key ? `${key.slice(0, 4)}****${key.slice(-4)}` : '',
      };
    });
    res.json(success(list));
  });

  /** POST /api/ai/models - 新增模型配置 */
  router.post('/models', (req: Request, res: Response) => {
    const { name, baseUrl, apiKey, model, enabled, apiFormat } = req.body;
    if (!name?.trim() || !baseUrl?.trim() || !model?.trim()) {
      res.status(400).json(error(40000, '名称、接口地址、模型名称不能为空'));
      return;
    }
    if (!apiKey?.trim()) {
      res.status(400).json(error(40000, 'API Key 不能为空'));
      return;
    }
    const fmt = apiFormat === 'anthropic' ? 'anthropic' : 'openai';
    const id = uuidv4();
    const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
    db.run(
      'INSERT INTO ai_models (id, name, base_url, api_key, model, api_format, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, name.trim(), baseUrl.trim(), apiKey.trim(), model.trim(), fmt, enabled === false ? 0 : 1, now, now]
    );
    auditRequest(audit, req, '新增 AI 模型配置', 'ai', `${name.trim()}（${model.trim()}，${fmt}，${enabled === false ? '禁用' : '启用'}）`);
    res.status(201).json(success({ id }, '新增成功'));
  });

  /** PUT /api/ai/models/:id - 更新模型配置（apiKey 留空表示不修改） */
  router.put('/models/:id', (req: Request, res: Response) => {
    const existing = db.get('SELECT * FROM ai_models WHERE id = ?', [req.params.id]) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json(error(40400, '模型配置不存在'));
      return;
    }
    const { name, baseUrl, apiKey, model, enabled, apiFormat } = req.body;
    if (!name?.trim() || !baseUrl?.trim() || !model?.trim()) {
      res.status(400).json(error(40000, '名称、接口地址、模型名称不能为空'));
      return;
    }
    const newKey = apiKey?.trim() ? String(apiKey).trim() : String(existing.api_key || '');
    const fmt = apiFormat === 'anthropic' ? 'anthropic' : 'openai';
    db.run(
      'UPDATE ai_models SET name = ?, base_url = ?, api_key = ?, model = ?, api_format = ?, enabled = ?, updated_at = ? WHERE id = ?',
      [name.trim(), baseUrl.trim(), newKey, model.trim(), fmt, enabled === false ? 0 : 1, dayjs().format('YYYY-MM-DD HH:mm:ss'), req.params.id]
    );
    auditRequest(audit, req, '编辑 AI 模型配置', 'ai',
      `${existing.name} → ${name.trim()}（${model.trim()}，${fmt}，${enabled === false ? '禁用' : '启用'}）${newKey !== existing.api_key ? '；已更新密钥' : ''}`);
    res.json(success(null, '更新成功'));
  });

  /** DELETE /api/ai/models/:id - 删除模型配置 */
  router.delete('/models/:id', (req: Request, res: Response) => {
    const existing = db.get('SELECT name, model FROM ai_models WHERE id = ?', [req.params.id]);
    if (!existing) {
      res.status(404).json(error(40400, '模型配置不存在'));
      return;
    }
    db.run('DELETE FROM ai_models WHERE id = ?', [req.params.id]);
    auditRequest(audit, req, '删除 AI 模型配置', 'ai', `${existing.name}（${existing.model}）`);
    res.json(success(null, '删除成功'));
  });

  /** POST /api/ai/models/:id/test - 测试已保存的模型配置连通性 */
  router.post('/models/:id/test', async (req: Request, res: Response) => {
    const cfgRow = db.get('SELECT * FROM ai_models WHERE id = ?', [req.params.id]) as Record<string, unknown> | undefined;
    if (!cfgRow) {
      res.status(404).json(error(40400, '模型配置不存在'));
      return;
    }
    const cfg: AiModelConfig = {
      baseUrl: String(cfgRow.base_url), apiKey: String(cfgRow.api_key || ''), model: String(cfgRow.model),
      apiFormat: cfgRow.api_format === 'anthropic' ? 'anthropic' : 'openai',
    };
    if (!cfg.apiKey) {
      res.status(400).json(error(40000, '该配置缺少 API Key'));
      return;
    }
    const result = await aiService.test(cfg);
    auditRequest(audit, req, '测试 AI 模型连接', 'ai', `${cfgRow.name}：${result.ok ? '成功' : '失败'}`);
    res.json(success(result, result.ok ? `连接成功（${result.latencyMs}ms）` : undefined));
  });

  /** POST /api/ai/chat - AI 对话（仅管理员及以上） */
  router.post('/chat', roleMiddleware(['super_admin', 'admin']), async (req: Request, res: Response) => {
    const userId = req.user!.userId;
    if (!db.get(`SELECT id FROM users WHERE id = ? AND role IN ('admin', 'super_admin')
      AND status = 'active' AND ldap_out_of_scope = 0`, [userId])) {
      res.status(403).json(error(40300, '账号未启用或没有使用 AI 助手的权限'));
      return;
    }
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId : '';
    if (!message) {
      res.status(400).json(error(40000, '问题内容不能为空'));
      return;
    }
    if (message.length > AI_QUESTION_LIMIT) {
      res.status(400).json(error(40000, `问题不能超过 ${AI_QUESTION_LIMIT} 个字符`));
      return;
    }
    const history = recentChatHistory(req.body?.history ?? []);
    if (!history) {
      res.status(400).json(error(40000, '对话历史格式无效'));
      return;
    }
    const cfgRow = modelId
      ? db.get('SELECT * FROM ai_models WHERE id = ? AND enabled = 1', [modelId]) as Record<string, unknown> | undefined
      : db.get('SELECT * FROM ai_models WHERE enabled = 1 ORDER BY created_at ASC LIMIT 1') as Record<string, unknown> | undefined;
    if (!cfgRow) {
      res.status(400).json(error(40000, '没有可用的 AI 模型，请联系管理员在系统设置中配置'));
      return;
    }
    const cfg: AiModelConfig = { baseUrl: String(cfgRow.base_url), apiKey: String(cfgRow.api_key || ''), model: String(cfgRow.model), apiFormat: cfgRow.api_format === 'anthropic' ? 'anthropic' : 'openai' };
    const modelName = String(cfgRow.name);
    const username = req.user?.username || '';
    const ip = req.clientIp || req.ip || req.socket.remoteAddress || 'unknown';

    const logChat = (answer: string, status: 'sent' | 'failed' | 'cancelled', errMsg = ''): void => {
      db.run(
        'INSERT INTO ai_chat_logs (id, user_id, username, question, answer, model, status, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [uuidv4(), userId, username, message, answer.slice(0, 4000), modelName, status, errMsg.slice(0, 500), dayjs().format('YYYY-MM-DD HH:mm:ss')]
      );
      const result = { sent: '成功', failed: '失败', cancelled: '已停止' }[status];
      auditRequest(audit, req, '使用 AI 助手', 'ai', `${modelName}：${result}`);
    };

    const streaming = req.body?.stream === true;
    const controller = new AbortController();
    const cancel = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', cancel);
    const sendEvent = (event: string, payload: object) => {
      if (!res.destroyed && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };
    let heartbeat: NodeJS.Timeout | undefined;
    let streamAnswer = '';
    const onDelta = (text: string) => {
      streamAnswer = (streamAnswer + text).slice(0, 4000);
      sendEvent('delta', { text });
    };
    if (streaming) {
      res.set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();
      heartbeat = setInterval(() => {
        if (!res.destroyed) res.write(': heartbeat\n\n');
      }, 15_000).unref();
    }

    try {
      const answer = await aiService.chat(message, cfg, { history, signal: controller.signal, ...(streaming ? { onDelta } : {}) });
      if (controller.signal.aborted) {
        logChat(streamAnswer, 'cancelled');
      } else if (streaming) {
        if (!streamAnswer) onDelta(answer);
        logChat(streamAnswer, 'sent');
        sendEvent('done', { model: modelName });
      } else {
        logChat(answer, 'sent');
        res.json(success({ answer, model: modelName }));
      }
    } catch (err) {
      if (controller.signal.aborted) {
        logChat(streamAnswer, 'cancelled');
      } else {
        const msg = (err as Error).message || '请求失败';
        logChat(streamAnswer || `ERROR: ${msg}`, 'failed', msg);
        if (streaming) sendEvent('error', { message: `AI 请求失败：${msg}` });
        else res.status(502).json(error(50200, `AI 请求失败：${msg}`));
      }
    } finally {
      clearInterval(heartbeat);
      res.off('close', cancel);
      if (streaming && !res.destroyed && !res.writableEnded) res.end();
    }
  });

  return router;
}
