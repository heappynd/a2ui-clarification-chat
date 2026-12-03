// server/index.ts
import express from 'express';
import cors from 'cors';
import { A2uiGenerator, CatalogConfig, ExpressFormatFactory } from '@a2ui/agent';
import { Catalog, basicCatalog } from '@a2ui/web_core/v1_0';
import { CLARIFY_CATALOG_ID, ClarificationWizardApi } from '../shared/clarify-schema.js';

const app = express();
app.use(cors());
app.use(express.json());

// 1. 注册后端 Catalog 与生成器
// const clarifyServerCatalog = new Catalog(CLARIFY_CATALOG_ID, [ClarificationWizardApi]);
const clarifyServerCatalog = new Catalog(
  CLARIFY_CATALOG_ID,
  '1.0', // 👈 加上协议版本
  [ClarificationWizardApi],
);
const generator = new A2uiGenerator(
  [new CatalogConfig(basicCatalog), new CatalogConfig(clarifyServerCatalog)],
  undefined,
  new ExpressFormatFactory(),
);
const a2uiProcessor = generator.createProcessor({
  '1.0': { supportedCatalogIds: [basicCatalog.id, CLARIFY_CATALOG_ID] },
});

// 2. 真实大模型调用函数（兼容 OpenAI / DeepSeek / 通义千问等接口）
async function callLLM(systemPrompt: string, userMessage: string): Promise<string> {
  const apiKey = process.env.LLM_API_KEY;
  const baseUrl = process.env.LLM_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.LLM_MODEL || 'gpt-4o-mini';

  if (!apiKey) {
    throw new Error('未设置 LLM_API_KEY');
  }

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`LLM 请求失败: ${res.status} ${await res.text()}`);
  }
  const data = (await res.json()) as any;
  return data.choices?.[0]?.message?.content ?? '';
}

// 3. 聊天接口
app.post('/api/chat', async (req, res) => {
  const { prompt, action, answersPayload } = req.body;

  // 情况 A：用户点完了澄清卡片的"确认并生成回答"
  if (action?.name === 'submit_clarification') {
    const summaryText = `已收到你的澄清选择：${JSON.stringify(answersPayload)}。接下来我将为你生成最终方案...`;

    // 如果配置了真实 LLM，可以把 answersPayload 拼进 prompt 再调一次 callLLM
    return res.json({
      replyText: summaryText,
      // 通知前端关闭澄清卡片
      a2uiMessages: [{ version: '1.0', deleteSurface: { surfaceId: action.surfaceId } }],
    });
  }

  // 情况 B：用户发送新问题 —— 未配置 Key 时直接返回 Mock 澄清卡片，方便你立刻测试交互
  if (!process.env.LLM_API_KEY) {
    return res.json({
      replyText: '你的需求还缺少几个关键信息，请先帮我确认一下：',
      a2uiMessages: [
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
      ],
    });
  }

  // 情况 C：已配置 LLM_API_KEY，调用真实大模型并用 a2uiProcessor 解析
  try {
    const systemPrompt = `
你是一个网页版智能助手。
如果用户的问题条件不明确，请使用 ClarificationWizard 组件向用户提出 2-3 个澄清问题（包含 single 或 multiple），并将 onConfirm 的 event.name 设为 "submit_clarification"。
如果问题已经明确，直接用文字回答即可。

${a2uiProcessor.promptSnippet}
    `;
    const rawOutput = await callLLM(systemPrompt, prompt ?? '');
    const parsed = a2uiProcessor.parseResponse(rawOutput);
    return res.json({
      replyText: parsed.text ?? '',
      a2uiMessages: parsed.messages ?? [],
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.listen(3001, () => {
  console.log('后端已启动: http://localhost:3001');
});