import { Database } from '../database/index.js';
import { normalizeMacAddress, parseAssetValues } from '../utils/asset-values.js';
import type { AiChatTurn } from '../utils/chat-history.js';
import { readAnthropicStream, readOpenAIStream, type AnthropicBlock, type ToolCall } from './ai-stream.js';

/** OpenAI 兼容接口配置（DeepSeek/GLM/Ollama等）或 Anthropic 接口（Kimi Code/Claude） */
export interface AiModelConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** 接口协议：openai（默认）或 anthropic */
  apiFormat?: 'openai' | 'anthropic';
}

interface ChatOptions {
  history?: AiChatTurn[];
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
}

type CompletionOptions = Pick<ChatOptions, 'signal' | 'onDelta'>;

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

const SYSTEM_PROMPT = `你是企业设备资产管理系统的智能助手。通过调用工具查询系统中的真实资产数据后回答用户问题。

可用工具：
1. get_asset_statistics — 资产整体统计：总数、按状态/部门/类型的数量分布、未填写使用人的设备数
2. search_assets — 搜索资产的各项字段，包括编号、名称、类型、型号、SN号、部门、使用人、归属账号、购入日期、状态、位置、详细位置、有线 MAC、无线 MAC、BMC MAC、主机名、备注和创建/更新时间

规则：
- 涉及具体资产、某个人的设备、数量统计时，必须先调用工具查询真实数据，禁止凭空编造
- 可参考前几轮问答理解追问中的“它”“这个设备”等指代。查询最新资产数据时重新调用工具，不能把历史回答当作当前结果
- 搜索某个使用人的设备时优先使用 user 参数（使用人姓名精确匹配）
- 按完整地址查设备时，有线使用 wiredMac、无线使用 wirelessMac、带外管理口使用 bmcMac；用户没指定类别时用 keyword 同时搜索三类 MAC。不要把“有线 MAC”等字段名当关键词
- 查询某台设备的地址或其他字段时，先按资产编号或名称搜索，再读取对应字段。区分字段为空、没有符合条件的资产和结果被截断；需要某些字段时用 fields 指定，用户要求查看全部字段时留空
- 回答使用中文，简洁准确。可用 Markdown 加粗、标题、列表、表格和行内代码；涉及多条资产时逐条呈现（含资产编号）
- 最多连续调用工具 3 轮，之后基于已获得的数据直接回答`;

type AssetSearchField = { label: string; column: string; kind?: 'exact' | 'mac' | 'list' };

// 只开放资产表中的业务字段。同一份定义用于工具参数、查询和返回结果。
const ASSET_FIELDS: Record<string, AssetSearchField> = {
  assetCode: { label: '资产编号', column: 'asset_code' },
  name: { label: '名称', column: 'name' },
  type: { label: '类型', column: 'type', kind: 'exact' },
  model: { label: '型号', column: 'model' },
  serialNumber: { label: 'SN号', column: 'serial_number', kind: 'exact' },
  department: { label: '部门', column: 'department', kind: 'exact' },
  user: { label: '使用人', column: 'TRIM("user")', kind: 'exact' },
  ownerUsername: { label: '归属账号', column: 'owner_username' },
  purchaseDate: { label: '购入日期', column: 'purchase_date' },
  status: { label: '状态', column: 'status', kind: 'exact' },
  location: { label: '位置', column: 'location' },
  detailedLocation: { label: '详细位置', column: 'detailed_location' },
  wiredMac: { label: '有线 MAC', column: 'wired_macs', kind: 'mac' },
  wirelessMac: { label: '无线 MAC', column: 'wireless_macs', kind: 'mac' },
  bmcMac: { label: 'BMC MAC', column: 'COALESCE(bmc_macs, bmc_mac)', kind: 'mac' },
  hostnames: { label: '主机名', column: 'hostnames', kind: 'list' },
  remark: { label: '备注', column: 'remark' },
  createdAt: { label: '创建时间', column: 'created_at' },
  updatedAt: { label: '更新时间', column: 'updated_at' },
};
const fieldEntries = Object.entries(ASSET_FIELDS);
const macFields = fieldEntries.filter(([, field]) => field.kind === 'mac');
const textMatches = (column: string) => `INSTR(LOWER(${column}), LOWER(?)) > 0`;

// 旧记录可能是单个地址文本，新记录为 JSON 数组；逐个地址比较以免串号误匹配。
function matchMacAddress(column: string): string {
  return `EXISTS (SELECT 1 FROM json_each(CASE
    WHEN json_valid(${column}) AND substr(ltrim(${column}), 1, 1) = '[' THEN ${column}
    ELSE json_array(${column})
  END) AS mac WHERE REPLACE(REPLACE(REPLACE(REPLACE(UPPER(mac.value), ':', ''), '-', ''), '.', ''), ' ', '') = ?)`;
}

/** AI 对话服务：对接 OpenAI 兼容接口（/chat/completions），通过工具调用查询资产数据 */
export class AiService {
  private db: Database;

  constructor(db: Database) { this.db = db; }

  private tools = [
    {
      type: 'function',
      function: {
        name: 'get_asset_statistics',
        description: '获取资产整体统计：总数、按状态/部门/类型的数量分布、未填写使用人的设备数',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    {
      type: 'function',
      function: {
        name: 'search_assets',
        description: '按条件搜索资产明细列表（最多返回50条及匹配总数）',
        parameters: {
          type: 'object',
          properties: {
            keyword: { type: 'string', description: '在所有资产字段中搜索；完整 MAC 地址可跨有线、无线、BMC 三类匹配' },
            ...Object.fromEntries(fieldEntries.map(([key, { label, kind }]) => [key, {
              type: 'string',
              description: kind === 'mac' ? `${label}（完整地址精确匹配，支持冒号、短横线、无分隔符、点分和空格分组）`
                : `${label}（${kind === 'exact' ? '精确匹配' : '包含文本'}）`,
            }])),
            fields: {
              type: 'array', items: { type: 'string', enum: Object.keys(ASSET_FIELDS) },
              description: '可选：只返回指定字段及资产编号、名称。留空时返回全部资产字段',
            },
          },
          required: [],
        },
      },
    },
  ];

  private async requestCompletion<T>(
    url: string, headers: Record<string, string>, payload: object, options: CompletionOptions,
    consume: (response: globalThis.Response) => Promise<T>,
  ): Promise<T> {
    const ctrl = new AbortController();
    const cancel = () => ctrl.abort(options.signal?.reason);
    if (options.signal?.aborted) cancel();
    options.signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => ctrl.abort(new Error('模型响应超时，请重试')), options.onDelta ? 120_000 : 60_000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const text = (await res.text()).slice(0, 300);
        throw new Error(`HTTP ${res.status}: ${text}`);
      }
      return await consume(res);
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', cancel);
    }
  }

  /** 单次对话补全请求（OpenAI 格式） */
  private completionOpenAI(
    cfg: AiModelConfig, messages: ChatMessage[], withTools: boolean, options: CompletionOptions,
  ): Promise<ChatMessage> {
    const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
    const emit = options.onDelta;
    return this.requestCompletion(url, { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` }, {
      model: cfg.model,
      messages,
      ...(emit ? { stream: true } : {}),
      ...(withTools ? { tools: this.tools, tool_choice: 'auto' } : {}),
    }, options, async (res) => {
      if (emit && res.body && res.headers.get('content-type')?.includes('text/event-stream')) {
        return readOpenAIStream(res.body, emit);
      }
      const data = await res.json();
      const message: ChatMessage = data.choices?.[0]?.message || { role: 'assistant', content: null };
      if (emit && message.content && !message.tool_calls?.length) emit(message.content);
      return message;
    });
  }

  /** Anthropic Messages API（/v1/messages，x-api-key + Bearer 双认证头以兼容 Kimi 等网关，content 为 block 数组） */
  private static ANTHROPIC_HEADERS = (apiKey: string) => ({
    'Content-Type': 'application/json',
    'x-api-key': apiKey,
    Authorization: `Bearer ${apiKey}`,
    'anthropic-version': '2023-06-01',
  });
  private completionAnthropic(
    cfg: AiModelConfig, messages: unknown[], withTools: boolean, options: CompletionOptions,
  ): Promise<AnthropicBlock[]> {
    const url = cfg.baseUrl.replace(/\/+$/, '') + '/v1/messages';
    const emit = options.onDelta;
    const anthropicTools = this.tools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
      input_schema: t.function.parameters,
    }));
    return this.requestCompletion(url, AiService.ANTHROPIC_HEADERS(cfg.apiKey), {
      model: cfg.model,
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      messages,
      ...(emit ? { stream: true } : {}),
      ...(withTools ? { tools: anthropicTools } : {}),
    }, options, async (res) => {
      if (emit && res.body && res.headers.get('content-type')?.includes('text/event-stream')) {
        return readAnthropicStream(res.body, emit);
      }
      const data = await res.json();
      const content: AnthropicBlock[] = data.content ?? [];
      if (emit && !content.some((block) => block.type === 'tool_use')) {
        for (const block of content) if (block.type === 'text' && block.text) emit(block.text);
      }
      return content;
    });
  }

  /** 执行工具查询（真实数据） */
  private runTool(name: string, args: Record<string, unknown>): unknown {
    if (name === 'get_asset_statistics') {
      const total = (this.db.get('SELECT COUNT(*) AS c FROM assets')?.c as number) || 0;
      const byStatus = this.db.all('SELECT status AS name, COUNT(*) AS count FROM assets GROUP BY status ORDER BY count DESC');
      const byDept = this.db.all('SELECT department AS name, COUNT(*) AS count FROM assets GROUP BY department ORDER BY count DESC');
      const byType = this.db.all('SELECT type AS name, COUNT(*) AS count FROM assets GROUP BY type ORDER BY count DESC');
      const noUser = (this.db.get("SELECT COUNT(*) AS c FROM assets WHERE TRIM(\"user\") = ''")?.c as number) || 0;
      return { total, byStatus, byDepartment: byDept, byType, unassignedCount: noUser };
    }
    if (name === 'search_assets') {
      const conditions: string[] = [];
      const values: unknown[] = [];
      const keyword = typeof args.keyword === 'string' ? args.keyword.trim() : '';
      if (keyword) {
        const matches = fieldEntries.map(([, { column }]) => textMatches(column));
        values.push(...fieldEntries.map(() => keyword));
        const mac = normalizeMacAddress(keyword);
        if (mac) {
          matches.push(...macFields.map(([, { column }]) => matchMacAddress(column)));
          values.push(...macFields.map(() => mac.replace(/:/g, '')));
        }
        conditions.push(`(${matches.join(' OR ')})`);
      }
      for (const [key, { column, label, kind }] of fieldEntries) {
        const raw = args[key];
        const value = typeof raw === 'string' ? raw.trim() : raw;
        if (value == null || value === '') continue;
        if (kind === 'mac') {
          const mac = typeof value === 'string' ? normalizeMacAddress(value) : null;
          if (!mac) return { error: `请提供一个完整的${label}地址，例如 B0:47:E9:4B:26:65` };
          conditions.push(matchMacAddress(column));
          values.push(mac.replace(/:/g, ''));
        } else if (typeof value === 'string') {
          conditions.push(kind === 'exact' ? `${column} = ?` : textMatches(column));
          values.push(value);
        }
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const total = (this.db.get(`SELECT COUNT(*) AS c FROM assets ${where}`, values)?.c as number) || 0;
      const requested = Array.isArray(args.fields) ? new Set(args.fields) : null;
      const projection = requested?.size
        ? fieldEntries.filter(([key]) => key === 'assetCode' || key === 'name' || requested.has(key))
        : fieldEntries;
      const rows = this.db.all(
        `SELECT ${projection.map(([key, { column }]) => `${column} AS "${key}"`).join(', ')}
         FROM assets ${where} ORDER BY asset_code LIMIT 50`,
        values
      );
      const assets: Record<string, unknown>[] = [];
      let remaining = 19_800; // 留出元数据空间，避免在工具输出长度上限处截断 JSON
      for (const row of rows) {
        const asset = Object.fromEntries(projection.map(([key, { label, kind }]) =>
          [label, kind === 'mac' || kind === 'list' ? parseAssetValues(row[key]) : row[key]]));
        remaining -= JSON.stringify(asset).length + 1;
        if (remaining < 0) break;
        assets.push(asset);
      }
      return { total, returned: assets.length, truncated: total > assets.length, assets };
    }
    return { error: `未知工具: ${name}` };
  }

  /** 对话主流程：按协议格式分发（OpenAI 或 Anthropic），带工具调用循环（最多3轮） */
  async chat(question: string, cfg: AiModelConfig, options: ChatOptions = {}): Promise<string> {
    const history: ChatMessage[] = (options.history ?? []).flatMap(({ question, answer }) => [
      { role: 'user', content: question },
      { role: 'assistant', content: answer },
    ]);
    let hasText = false;
    const nextCompletion = (): CompletionOptions => {
      const { signal, onDelta } = options;
      if (!onDelta) return { signal };
      let started = false;
      return { signal, onDelta: (text) => {
        if (!text) return;
        if (!started && hasText) onDelta('\n\n');
        started = hasText = true;
        onDelta(text);
      } };
    };
    if (cfg.apiFormat === 'anthropic') {
      return this.chatAnthropic(question, cfg, history, nextCompletion);
    }
    const messages: ChatMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...history,
      { role: 'user', content: question },
    ];
    for (let round = 0; round < 3; round++) {
      const msg = await this.completionOpenAI(cfg, messages, true, nextCompletion());
      if (msg.tool_calls && msg.tool_calls.length > 0) {
        messages.push(msg);
        for (const tc of msg.tool_calls) {
          let args: Record<string, unknown> | null = null;
          try { args = JSON.parse(tc.function?.arguments || '{}'); } catch { /* 由工具结果提示模型修正 */ }
          const result = args && typeof args === 'object' && !Array.isArray(args)
            ? this.runTool(tc.function?.name || '', args) : { error: '工具参数必须是有效的 JSON 对象' };
          messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result).slice(0, 20000) });
        }
        continue;
      }
      return msg.content || '（模型返回了空回复）';
    }
    const final = await this.completionOpenAI(cfg, [...messages, { role: 'user', content: '请基于以上查询结果直接给出最终回答。' }], false, nextCompletion());
    return final.content || '（模型返回了空回复）';
  }

  /** Anthropic 格式对话主流程（工具调用循环） */
  private async chatAnthropic(
    question: string, cfg: AiModelConfig, history: ChatMessage[], nextCompletion: () => CompletionOptions,
  ): Promise<string> {
    const messages: { role: string; content: unknown }[] = [
      ...history,
      { role: 'user', content: [{ type: 'text', text: question }] },
    ];
    const textOf = (content: { type: string; text?: string }[]): string =>
      content.filter((b) => b.type === 'text').map((b) => b.text || '').join('') || '';

    for (let round = 0; round < 3; round++) {
      const content = await this.completionAnthropic(cfg, messages, true, nextCompletion());
      const toolUses = content.filter((b) => b.type === 'tool_use');
      if (toolUses.length === 0) {
        return textOf(content) || '（模型返回了空回复）';
      }
      messages.push({ role: 'assistant', content });
      const results = toolUses.map((tu) => ({
        type: 'tool_result',
        tool_use_id: tu.id,
        content: JSON.stringify(this.runTool(tu.name || '', tu.input || {})).slice(0, 20000),
      }));
      messages.push({ role: 'user', content: results });
    }
    messages.push({ role: 'user', content: [{ type: 'text', text: '请基于以上查询结果直接给出最终回答。' }] });
    const final = await this.completionAnthropic(cfg, messages, false, nextCompletion());
    return textOf(final) || '（模型返回了空回复）';
  }

  /** 连接测试：发送短消息并限制输出长度，快速返回（支持 OpenAI / Anthropic 两种协议） */
  async test(cfg: AiModelConfig): Promise<{ ok: boolean; latencyMs: number; reply?: string; error?: string }> {
    const start = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      let res: globalThis.Response;
      if (cfg.apiFormat === 'anthropic') {
        res = await fetch(cfg.baseUrl.replace(/\/+$/, '') + '/v1/messages', {
          method: 'POST',
          headers: AiService.ANTHROPIC_HEADERS(cfg.apiKey),
          body: JSON.stringify({
            model: cfg.model,
            max_tokens: 20,
            messages: [{ role: 'user', content: '请只回复四个字：连接成功' }],
          }),
          signal: ctrl.signal,
        });
      } else {
        res = await fetch(cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
          body: JSON.stringify({
            model: cfg.model,
            messages: [{ role: 'user', content: '请只回复四个字：连接成功' }],
            max_tokens: 20,
          }),
          signal: ctrl.signal,
        });
      }
      clearTimeout(timer);
      if (!res.ok) {
        const text = (await res.text()).slice(0, 300);
        throw new Error(`HTTP ${res.status}: ${text}`);
      }
      const data = await res.json();
      let reply = '';
      if (cfg.apiFormat === 'anthropic') {
        reply = (data.content || []).filter((b: { type: string }) => b.type === 'text').map((b: { text?: string }) => b.text || '').join('');
      } else {
        reply = data.choices?.[0]?.message?.content || '';
      }
      return { ok: true, latencyMs: Date.now() - start, reply: reply.slice(0, 50) };
    } catch (err) {
      clearTimeout(timer);
      const msg = (err as Error).name === 'AbortError' ? '请求超时（30秒）' : (err as Error).message;
      return { ok: false, latencyMs: Date.now() - start, error: msg };
    }
  }
}
