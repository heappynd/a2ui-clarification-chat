# A2UI Clarification Chat

一个基于 **A2UI** 的流式澄清聊天 Demo：当用户需求不够明确时，模型先通过 A2UI 渲染交互式澄清卡片；用户确认后，再流式生成 Markdown 方案。

## 功能

- **交互式澄清卡片**：A2UI 动态渲染 2–3 个单选 / 多选问题，支持上一题、跳过、确认
- **SSE 流式回复**：前端用 `fetch` + `ReadableStream` 解析标准 SSE
- **最终方案纯 Markdown**：确认后不再经过 A2UI/Express DSL 解析，直接流式输出 Markdown
- **Streamdown 渲染**：代码高亮、Mermaid 流程图、CJK 标点支持
- **兼容 OpenAI 风格接口**：可接 DeepSeek、通义千问等
- **本地 Mock**：未配置 `LLM_API_KEY` 时返回内置澄清卡片，方便先体验交互

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | React 19 · TypeScript · Vite · Tailwind CSS v4 · Streamdown |
| A2UI | `@a2ui/react` · `@a2ui/web_core` · `@a2ui/agent` |
| 后端 | Express 5 · SSE · OpenAI 兼容接口 |
| 共享 Schema | Zod |

## 工作流程

1. 用户输入需求，前端 `POST /api/chat`，请求体为 `{ prompt }`
2. 后端调用 LLM 流式接口，并用 A2UI 的 Express DSL 解析器识别卡片
3. 前端通过 `a2ui` 事件渲染澄清卡片
4. 用户确认后，前端发送 `{ action, prompt, answersPayload }`
5. 后端先发 `deleteSurface` 删除卡片，再以纯文本 SSE 流式输出最终 Markdown
6. 前端用 Streamdown 渲染最终方案

## SSE 事件

| 事件 | 说明 |
| --- | --- |
| `text` | 文本增量 |
| `a2ui` | A2UI 消息（`createSurface` / `updateComponents` / `deleteSurface`） |
| `warning` | 单块内容校验失败等警告 |
| `error` | 请求或模型调用失败 |
| `done` | 本次流结束 |

## 目录结构

```text
.
├─ server/                      # Express + SSE + LLM 流式调用
│  └─ index.ts
├─ shared/
│  └─ clarify-schema.ts         # ClarificationWizard 的 A2UI schema 与选项规范化
├─ web/                         # React 前端
│  ├─ src/
│  │  ├─ App.tsx
│  │  ├─ sse.ts                 # SSE 客户端解析
│  │  ├─ clarify-bridge.ts      # 保存原始 prompt 与澄清答案
│  │  └─ components/
│  │     └─ ClarificationWizard.tsx
│  └─ index.html
├─ .agents/skills/streamdown/   # 由 skills CLI 安装的 Streamdown skill
└─ skills-lock.json
```

## 快速开始

### 1. 安装依赖

项目没有根 `package.json`，三个子项目分别安装：

```bash
cd shared && pnpm install
cd ../server && pnpm install
cd ../web && pnpm install
```

### 2. 配置 LLM

在 `server/.env` 中写入（该文件已被 `.gitignore` 忽略）：

```bash
LLM_API_KEY=your-api-key
LLM_BASE_URL=https://maas.qianwenaiapi.com/compatible-mode/v1
LLM_MODEL=deepseek-v4.1-flash-1017
```

`LLM_BASE_URL` 填 OpenAI 兼容接口的基础地址，不要带 `/chat/completions`。

### 3. 启动

```bash
# 终端 1：后端（http://localhost:3001）
cd server && pnpm dev

# 终端 2：前端（http://localhost:5173）
cd web && pnpm dev
```

打开 <http://localhost:5173>。Vite 已把 `/api` 代理到 `http://localhost:3001`。

### 4. 构建

```bash
cd web && pnpm build
```

## 说明

- A2UI 只负责澄清卡片；最终回答是普通 Markdown 文本，不再经过 A2UI 解析。
- 未配置 `LLM_API_KEY` 时，后端会返回内置的 Mock 澄清卡片，方便测试前端交互。
- Streamdown 的样式需要 Tailwind 扫描 `node_modules`，相关配置在 `web/src/index.css`。