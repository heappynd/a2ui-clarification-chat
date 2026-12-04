// server/index.ts
import { existsSync } from 'node:fs';
import express from 'express';
import type { Response } from 'express';
import cors from 'cors';
import {
  A2uiGenerator,
  CatalogConfig,
  ExpressFormatFactory,
  type StreamPart,
} from '@a2ui/agent';
import { Catalog, basicCatalog } from '@a2ui/web_core/v1_0';
import { CLARIFY_CATALOG_ID, ClarificationWizardApi } from '../shared/clarify-schema.js';
import {
  addMessage,
  createConversation,
  deleteConversation,
  findConversation,
  getConversationDetail,
  initDb,
  isDbReady,
  listConversations,
  loadHistory,
  renameConversation,
  resolveClarifications,
  titleFromPrompt,
  touchConversationTitle,
  type LlmHistoryMessage,
} from './db.js';

// 加载 server/.env（存在时），方便本地配置 LLM 凭据
const envPath = new URL('.env', import.meta.url);
if (existsSync(envPath)) process.loadEnvFile(envPath);

const app = express();
app.use(cors());
app.use(express.json());

// 1. 注册后端 Catalog 与生成器
const clarifyServerCatalog = new Catalog(CLARIFY_CATALOG_ID, '1.0', [ClarificationWizardApi]);
const generator = new A2uiGenerator(
  [new CatalogConfig(basicCatalog), new CatalogConfig(clarifyServerCatalog)],
  undefined,
  new ExpressFormatFactory(),
);
const a2uiProcessor = generator.createProcessor({
  '1.0': { supportedCatalogIds: [basicCatalog.id, CLARIFY_CATALOG_ID] },
});

function buildSystemPrompt(): string {
  return `
你是一个网页版智能助手。
如果用户的问题条件不明确，请使用 ClarificationWizard 组件向用户提出 2-3 个澄清问题（包含 single 或 multiple），并将 onConfirm 的 event.name 设为 "submit_clarification"。
如果问题已经明确，直接用文字回答即可。
questions[].options 支持字符串数组或 { "label": "...", "value": "..." } 对象数组。

${a2uiProcessor.promptSnippet}
  `;
}

function buildFinalPrompt(prompt: unknown, answersPayload: unknown): string {
  const answers = (answersPayload as { answers?: Record<string, unknown> } | undefined)?.answers ?? {};
  const skipped = (answersPayload as { skipped?: Record<string, unknown> } | undefined)?.skipped ?? {};

  const answerLines = Object.entries(answers).map(([id, value]) => {
    const text = Array.isArray(value) ? value.join('、') : String(value);
    return `${id}: ${text}`;
  });
  const skippedIds = Object.entries(skipped)
    .filter(([, value]) => Boolean(value))
    .map(([id]) => id);

  return [
    `用户最初的需求：${typeof prompt === 'string' && prompt ? prompt : '（未提供）'}`,
    '用户的澄清回答：',
    answerLines.length > 0 ? answerLines.join('\n') : '（无）',
    skippedIds.length > 0 ? `跳过的问题：${skippedIds.join('、')}` : '',
    '',
    '请根据以上信息给出最终方案，不要再次调用 ClarificationWizard。',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildFinalSystemPrompt(): string {
  return [
    '你是一个网页版智能助手。用户已经通过澄清卡片补充了需求。',
    '请直接给出清晰、可执行的最终方案。',
    '使用 Markdown 格式输出，可以用标题、列表、表格和代码块。',
    '不要输出 A2UI、Express DSL 或 JSON 结构，也不要再次向用户提问。',
  ].join('\n');
}

// 2. 真实大模型流式调用（兼容 OpenAI / DeepSeek / 通义千问等接口）
async function callLLMStream(
  systemPrompt: string,
  messages: LlmHistoryMessage[],
  onText: (text: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const apiKey = process.env.LLM_API_KEY;
  const baseUrl = process.env.LLM_BASE_URL || 'https://maas.qianwenaiapi.com/compatible-mode/v1';
  const model = process.env.LLM_MODEL || 'deepseek-v4.1-flash-1017';

  if (!apiKey) {
    throw new Error('未设置 LLM_API_KEY');
  }

  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      model,
      stream: true,
      messages: [{ role: 'system', content: systemPrompt }, ...messages],
    }),
    signal,
  });

  if (!res.ok) {
    throw new Error(`LLM 请求失败: ${res.status} ${await res.text()}`);
  }
  if (!res.body) {
    throw new Error('LLM 响应没有可读取的流');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;

  try {
    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newlineIndex: number;
      while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newlineIndex).trimEnd();
        buffer = buffer.slice(newlineIndex + 1);

        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        if (payload === '[DONE]') {
          finished = true;
          break;
        }

        try {
          const json = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string | null } }>;
          };
          const text = json.choices?.[0]?.delta?.content;
          if (typeof text === 'string' && text) onText(text);
        } catch {
          // 忽略 keep-alive、注释或无法解析的行
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

// 3. SSE 输出
function openSse(res: Response): void {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  res.write(': stream open\n\n');
}

function sendSse(res: Response, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function emitPart(res: Response, part: StreamPart): void {
  switch (part.type) {
    case 'text':
      sendSse(res, 'text', { text: part.text });
      break;
    case 'a2ui':
      sendSse(res, 'a2ui', { messages: part.a2ui });
      break;
    case 'error':
      sendSse(res, 'warning', { message: part.error.message });
      break;
  }
}

interface CollectedReply {
  text: string;
  a2uiMessages: unknown[];
}

async function streamLlmReply(
  res: Response,
  systemPrompt: string,
  messages: LlmHistoryMessage[],
): Promise<CollectedReply> {
  const result: CollectedReply = { text: '', a2uiMessages: [] };
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);

  // 大模型有时会思考较久，定时注释行可防止代理/网关提前断开
  const heartbeat = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
  }, 15_000);

  const stream = a2uiProcessor.openStream({ afterRejectedBlock: 'continue' });

  const emitParts = (parts: StreamPart[]) => {
    for (const part of parts) {
      if (part.type === 'text') result.text += part.text;
      if (part.type === 'a2ui') result.a2uiMessages.push(...part.a2ui);
      emitPart(res, part);
    }
  };

  try {
    await callLLMStream(
      systemPrompt,
      messages,
      (chunk) => {
        try {
          emitParts(stream.feed(chunk));
        } catch (err) {
          const partialResults = (err as { partialResults?: StreamPart[] }).partialResults;
          if (partialResults) emitParts(partialResults);
          throw err;
        }
      },
      controller.signal,
    );

    try {
      emitParts(stream.close());
    } catch (err) {
      const partialResults = (err as { partialResults?: StreamPart[] }).partialResults;
      if (partialResults) emitParts(partialResults);
      throw err;
    }

    sendSse(res, 'done', {});
  } catch (err) {
    if (!controller.signal.aborted) {
      const message = err instanceof Error ? err.message : String(err);
      sendSse(res, 'error', { message });
    }
  } finally {
    clearInterval(heartbeat);
    res.off('close', onClose);
    if (!res.writableEnded) res.end();
  }

  return result;
}

// 最终方案是纯 Markdown 文本，直接按文本流输出，不再交给 A2UI 解析器
async function streamTextReply(
  res: Response,
  systemPrompt: string,
  messages: LlmHistoryMessage[],
): Promise<CollectedReply> {
  const result: CollectedReply = { text: '', a2uiMessages: [] };
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);

  const heartbeat = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
  }, 15_000);

  try {
    await callLLMStream(
      systemPrompt,
      messages,
      (chunk) => {
        result.text += chunk;
        sendSse(res, 'text', { text: chunk });
      },
      controller.signal,
    );
    sendSse(res, 'done', {});
  } catch (err) {
    if (!controller.signal.aborted) {
      const message = err instanceof Error ? err.message : String(err);
      sendSse(res, 'error', { message });
    }
  } finally {
    clearInterval(heartbeat);
    res.off('close', onClose);
    if (!res.writableEnded) res.end();
  }

  return result;
}

async function persistAssistant(
  conversationId: string | null,
  text: string,
  a2uiMessages?: unknown[],
): Promise<void> {
  if (!conversationId) return;
  if (!text.trim() && !a2uiMessages?.length) return;

  try {
    await addMessage(
      conversationId,
      'assistant',
      text,
      a2uiMessages?.length ? { a2uiMessages, resolved: false } : null,
    );
  } catch (err) {
    console.error('[chat] 保存助手消息失败：', err);
  }
}

const MOCK_CLARIFY_MESSAGES = [
  {
    version: '1.0',
    createSurface: {
      surfaceId: 'clarify_card',
      catalogId: CLARIFY_CATALOG_ID,
    },
  },
  {
    version: '1.0',
    updateComponents: {
      surfaceId: 'clarify_card',
      components: [
        {
          id: 'root',
          component: 'ClarificationWizard',
          heading: '需要确认几个细节',
          questions: [
            {
              id: 'platform',
              title: '1. 目标运行平台是？（可多选）',
              type: 'multiple',
              options: [
                { label: 'Web 网页端', value: 'Web' },
                { label: '微信小程序', value: 'MiniProgram' },
                { label: 'App（iOS / Android）', value: 'App' },
              ],
            },
            {
              id: 'framework',
              title: '2. 偏好的前端技术栈？（单选）',
              type: 'single',
              options: [
                { label: 'React + TypeScript', value: 'React' },
                { label: 'Vue 3 + TypeScript', value: 'Vue3' },
              ],
            },
            {
              id: 'timeline',
              title: '3. 预期上线周期？（单选）',
              type: 'single',
              options: [
                { label: '1 周内快速验证', value: '1周内' },
                { label: '1 个月内正式上线', value: '1个月内' },
              ],
            },
          ],
          onConfirm: {
            event: { name: 'submit_clarification' },
          },
        },
      ],
    },
  },
];

// 4. 历史记录 REST 接口
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, db: isDbReady() });
});

app.get('/api/conversations', async (_req, res) => {
  if (!isDbReady()) {
    res.status(503).json({ error: '数据库未就绪，请先启动 Docker 数据库' });
    return;
  }
  try {
    res.json({ conversations: await listConversations() });
  } catch (err) {
    console.error('[api] 读取会话列表失败：', err);
    res.status(500).json({ error: '读取会话列表失败' });
  }
});

app.post('/api/conversations', async (req, res) => {
  if (!isDbReady()) {
    res.status(503).json({ error: '数据库未就绪，请先启动 Docker 数据库' });
    return;
  }
  try {
    const title = typeof req.body?.title === 'string' ? req.body.title : '新对话';
    res.status(201).json({ conversation: await createConversation(title) });
  } catch (err) {
    console.error('[api] 创建会话失败：', err);
    res.status(500).json({ error: '创建会话失败' });
  }
});

app.get('/api/conversations/:id', async (req, res) => {
  if (!isDbReady()) {
    res.status(503).json({ error: '数据库未就绪，请先启动 Docker 数据库' });
    return;
  }
  try {
    const conversation = await getConversationDetail(req.params.id);
    if (!conversation) {
      res.status(404).json({ error: '会话不存在' });
      return;
    }
    res.json({ conversation });
  } catch (err) {
    console.error('[api] 读取会话失败：', err);
    res.status(500).json({ error: '读取会话失败' });
  }
});

app.patch('/api/conversations/:id', async (req, res) => {
  if (!isDbReady()) {
    res.status(503).json({ error: '数据库未就绪，请先启动 Docker 数据库' });
    return;
  }
  try {
    const title = typeof req.body?.title === 'string' ? req.body.title : '';
    const updated = await renameConversation(req.params.id, title);
    if (!updated) {
      res.status(404).json({ error: '会话不存在或标题为空' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('[api] 重命名会话失败：', err);
    res.status(500).json({ error: '重命名会话失败' });
  }
});

app.delete('/api/conversations/:id', async (req, res) => {
  if (!isDbReady()) {
    res.status(503).json({ error: '数据库未就绪，请先启动 Docker 数据库' });
    return;
  }
  try {
    const removed = await deleteConversation(req.params.id);
    if (!removed) {
      res.status(404).json({ error: '会话不存在' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('[api] 删除会话失败：', err);
    res.status(500).json({ error: '删除会话失败' });
  }
});

// 5. 聊天接口（SSE）
app.post('/api/chat', async (req, res) => {
  const { prompt, action, answersPayload } = req.body ?? {};
  const requestedConversationId =
    typeof req.body?.conversationId === 'string' ? req.body.conversationId : null;
  const isAction = action?.name === 'submit_clarification';
  const userPrompt = typeof prompt === 'string' ? prompt.trim() : '';

  openSse(res);

  let conversationId: string | null = null;
  let history: LlmHistoryMessage[] = [];

  // 先落库，再开始流式输出，这样刷新页面也能恢复历史
  if (isDbReady()) {
    try {
      let conversation = requestedConversationId
        ? await findConversation(requestedConversationId)
        : null;
      if (!conversation) {
        conversation = await createConversation(userPrompt || '新对话');
      }
      conversationId = conversation.id;
      history = await loadHistory(conversationId);

      if (isAction) {
        const answers =
          answersPayload && typeof answersPayload === 'object'
            ? (answersPayload as Record<string, unknown>)
            : null;
        await resolveClarifications(conversationId, answers);
      } else if (userPrompt) {
        await addMessage(conversationId, 'user', userPrompt);
        await touchConversationTitle(conversationId, userPrompt);
        // 用户跳过旧卡片、直接发了新问题，旧卡片视为已过期
        await resolveClarifications(conversationId);
      }

      const title =
        conversation.title === '新对话' && userPrompt
          ? titleFromPrompt(userPrompt)
          : conversation.title;

      sendSse(res, 'meta', { conversationId, title });
    } catch (err) {
      console.error('[chat] 会话持久化失败，本次改为无历史模式：', err);
      conversationId = null;
      history = [];
    }
  }

  // 情况 A：用户点完了澄清卡片的“确认并生成回答”
  if (isAction) {
    if (typeof action.surfaceId === 'string') {
      sendSse(res, 'a2ui', {
        messages: [{ version: '1.0', deleteSurface: { surfaceId: action.surfaceId } }],
      });
    }

    if (!process.env.LLM_API_KEY) {
      const text = `已收到你的澄清选择：${JSON.stringify(answersPayload)}。配置 LLM_API_KEY 后会继续生成最终方案。`;
      sendSse(res, 'text', { text });
      sendSse(res, 'done', {});
      res.end();
      await persistAssistant(conversationId, text);
      return;
    }

    // 优先使用数据库中最后一条用户消息，刷新页面后也不会丢失原始需求
    const latestUserPrompt =
      [...history].reverse().find((message) => message.role === 'user')?.content ??
      (typeof prompt === 'string' ? prompt : '');

    const result = await streamTextReply(res, buildFinalSystemPrompt(), [
      ...history,
      { role: 'user', content: buildFinalPrompt(latestUserPrompt, answersPayload) },
    ]);
    await persistAssistant(conversationId, result.text);
    return;
  }

  // 情况 B：未配置 Key 时直接返回 Mock 澄清卡片，方便立刻测试交互
  if (!process.env.LLM_API_KEY) {
    const text = '你的需求还缺少几个关键信息，请先帮我确认一下：';
    sendSse(res, 'text', { text });
    sendSse(res, 'a2ui', { messages: MOCK_CLARIFY_MESSAGES });
    sendSse(res, 'done', {});
    res.end();
    await persistAssistant(conversationId, text, MOCK_CLARIFY_MESSAGES);
    return;
  }

  // 情况 C：已配置 LLM_API_KEY，流式调用大模型并用 A2UI 解析器逐段输出
  const result = await streamLlmReply(res, buildSystemPrompt(), [
    ...history,
    { role: 'user', content: userPrompt },
  ]);
  await persistAssistant(conversationId, result.text, result.a2uiMessages);
});

app.listen(3001, () => {
  console.log('后端已启动: http://localhost:3001');
  void initDb();
});