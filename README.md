# A2UI Clarification Chat

一个基于 **A2UI** 的流式澄清聊天应用：左侧是历史会话，右侧是对话区。当用户需求不够明确时，模型先通过 A2UI 渲染交互式澄清卡片；用户确认后，再流式生成 Markdown 方案。

整体体验接近通用网页版 AI（如 DeepSeek），但把「先澄清、再回答」做成了核心交互。

## 功能

- **类 DeepSeek 布局**：左侧历史会话列表，右侧对话区，支持新建、切换、删除会话，移动端自动折叠侧边栏
- **历史记录持久化**：PostgreSQL 保存会话与消息，刷新或换设备后仍可恢复
- **多轮上下文**：后续提问会带上当前会话的历史消息
- **交互式澄清卡片**：A2UI 动态渲染 2–3 个单选 / 多选问题，支持上一题、跳过、确认
- **卡片保留与回放**：确认后卡片不会消失，而是转为只读摘要并保留用户选择；刷新、切换会话后仍能看到；未确认的卡片刷新后会恢复为可交互状态
- **SSE 流式回复**：前端用 `fetch` + `ReadableStream` 解析标准 SSE，支持手动停止生成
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
| 数据库 | PostgreSQL 17 · Docker Compose · `pg` |
| 共享 Schema | Zod |

## 工作流程

1. 用户输入需求，前端 `POST /api/chat`，请求体为 `{ prompt, conversationId? }`
2. 服务端创建或复用会话，先把用户消息写入数据库，再发 `meta` 事件返回 `conversationId`
3. 后端调用 LLM 流式接口，并用 A2UI 的 Express DSL 解析器识别澄清卡片
4. 前端通过 `a2ui` 事件渲染卡片；卡片定义以 `payload` 存在消息里，刷新后可恢复
5. 用户确认后，前端把当前卡片就地转为只读摘要；后端把用户选择写入该消息的 `payload.answers`，再以纯文本 SSE 流式输出最终 Markdown
6. 刷新或切换会话时，已确认 / 已跳过的卡片按消息顺序以只读摘要展示；未确认的卡片恢复为交互状态
7. 前端用 Streamdown 渲染最终方案；服务端把助手消息写入数据库

## SSE 事件

| 事件 | 说明 |
| --- | --- |
| `meta` | 会话元信息（`conversationId`、`title`），新会话创建后立即返回 |
| `text` | 文本增量 |
| `a2ui` | A2UI 消息（`createSurface` / `updateComponents` / `deleteSurface`） |
| `warning` | 单块内容校验失败等警告 |
| `error` | 请求或模型调用失败 |
| `done` | 本次流结束 |

## REST API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查，返回数据库是否就绪 |
| `GET` | `/api/conversations` | 会话列表（按更新时间倒序） |
| `POST` | `/api/conversations` | 新建会话 |
| `GET` | `/api/conversations/:id` | 会话详情，包含消息与 A2UI payload |
| `PATCH` | `/api/conversations/:id` | 重命名会话 |
| `DELETE` | `/api/conversations/:id` | 删除会话（消息级联删除） |
| `POST` | `/api/chat` | SSE 聊天接口 |

## 目录结构

```text
.
├─ docker-compose.yml            # PostgreSQL 17
├─ server/
│  ├─ index.ts                   # Express + SSE + LLM 流式调用
│  ├─ db.ts                      # 会话 / 消息持久化
│  └─ .env.example
├─ shared/
│  └─ clarify-schema.ts          # ClarificationWizard 的 A2UI schema 与选项规范化
├─ web/                          # React 前端
│  ├─ src/
│  │  ├─ App.tsx                 # 布局、SSE 消费、会话切换
│  │  ├─ api.ts                  # 历史会话 REST 客户端
│  │  ├─ sse.ts                  # SSE 客户端解析
│  │  ├─ clarify-bridge.ts       # 保存原始 prompt 与澄清答案
│  │  └─ components/
│  │     ├─ Sidebar.tsx          # 左侧历史会话
│  │     ├─ ClarificationWizard.tsx
│  │     └─ icons.tsx
│  └─ index.html
├─ .agents/skills/streamdown/    # 由 skills CLI 安装的 Streamdown skill
└─ skills-lock.json
```

## 快速开始

### 1. 启动数据库

需要 Docker Desktop 正在运行：

```bash
docker compose up -d
```

默认连接串：

```text
postgres://a2ui:a2ui@localhost:5433/a2ui
```

数据保存在 Docker volume `a2ui-pgdata` 中，停止容器不会丢失。

### 2. 安装依赖

项目没有根 `package.json`，三个子项目分别安装：

```bash
cd shared && pnpm install
cd ../server && pnpm install
cd ../web && pnpm install
```

### 3. 配置环境变量

复制示例文件并填入 LLM 配置（`.env` 已被 `.gitignore` 忽略）：

```bash
cp server/.env.example server/.env
```

```bash
LLM_API_KEY=your-api-key
LLM_BASE_URL=https://maas.qianwenaiapi.com/compatible-mode/v1
LLM_MODEL=deepseek-v4.1-flash-1017
DATABASE_URL=postgres://a2ui:a2ui@localhost:5433/a2ui
```

`LLM_BASE_URL` 填 OpenAI 兼容接口的基础地址，不要带 `/chat/completions`。`DATABASE_URL` 不填时也会使用上面的默认值。

### 4. 启动

```bash
# 终端 1：后端（http://localhost:3001）
cd server && pnpm dev

# 终端 2：前端（http://localhost:5173）
cd web && pnpm dev
```

打开 <http://localhost:5173>。Vite 已把 `/api` 代理到 `http://localhost:3001`。

### 5. 构建

```bash
cd web && pnpm build
```

## 数据表

后端启动时会自动建表：

- `conversations`：`id`（uuid）、`title`、`created_at`、`updated_at`
- `messages`：`id`、`conversation_id`、`role`、`content`、`payload`（jsonb，保存 A2UI 卡片、`resolved` 状态、用户选择 `answers`）、`created_at`

如果数据库暂时不可用，服务端会重试连接；在此期间聊天仍可使用，但历史记录功能会提示未连接。

## 说明

- A2UI 只负责澄清卡片；最终回答是普通 Markdown 文本，不再经过 A2UI 解析。
- 未配置 `LLM_API_KEY` 时，后端会返回内置的 Mock 澄清卡片，方便测试前端交互。
- Streamdown 的样式需要 Tailwind 扫描 `node_modules`，相关配置在 `web/src/index.css`。
- 当前没有登录与多用户隔离，适合本地或内网演示；公网部署前请补上认证与访问控制。