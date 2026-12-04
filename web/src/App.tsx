// web/src/App.tsx
import { useEffect, useState } from 'react';
import { renderMarkdown } from '@a2ui/markdown-it';
import { A2uiSurface, type ReactCatalogComponent } from '@a2ui/react';
import {
  type ActionPayload,
  Catalog,
  MessageProcessor,
  type SurfaceModel,
  basicCatalog,
  injectBasicCatalogStyles,
  setMarkdownRenderer,
} from '@a2ui/web_core/v1_0';
import { code } from '@streamdown/code';
import { cjk } from '@streamdown/cjk';
import { mermaid } from '@streamdown/mermaid';
import { Streamdown } from 'streamdown';
import { CLARIFY_CATALOG_ID } from '../../shared/clarify-schema';
import { ClarificationWizard } from './components/ClarificationWizard';
import { getLatestClarifyAnswers, getLatestPrompt, setLatestPrompt } from './clarify-bridge';
import { streamSse } from './sse';

injectBasicCatalogStyles();
setMarkdownRenderer(renderMarkdown);

const streamdownPlugins = { code, mermaid, cjk };

const clarifyCatalog = new Catalog<ReactCatalogComponent>(
  CLARIFY_CATALOG_ID,
  '1.0',
  [ClarificationWizard],
);

type ChatRole = 'user' | 'assistant';

interface ChatMessage {
  id: string;
  role: ChatRole;
  text: string;
  pending: boolean;
}

function createId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function App() {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [surfaces, setSurfaces] = useState<SurfaceModel<ReactCatalogComponent>[]>([]);
  const [streaming, setStreaming] = useState(false);

  const pushMessage = (role: ChatRole, text: string): string => {
    const id = createId();
    setMessages((prev) => [...prev, { id, role, text, pending: false }]);
    return id;
  };

  const pushPendingAssistant = (): string => {
    const id = createId();
    setMessages((prev) => [...prev, { id, role: 'assistant', text: '', pending: true }]);
    return id;
  };

  const appendAssistantText = (id: string, text: string) => {
    setMessages((prev) =>
      prev.map((message) =>
        message.id === id ? { ...message, text: message.text + text } : message,
      ),
    );
  };

  const finishAssistant = (id: string) => {
    setMessages((prev) =>
      prev.flatMap((message) => {
        if (message.id !== id) return [message];
        // 只有 A2UI 卡片、没有文字时，不留下空气泡
        if (!message.text) return [];
        return [{ ...message, pending: false }];
      }),
    );
  };

  const runStream = async (
    processor: MessageProcessor<ReactCatalogComponent>,
    payload: Record<string, unknown>,
  ) => {
    const assistantId = pushPendingAssistant();
    setStreaming(true);

    try {
      await streamSse('/api/chat', payload, async ({ event, data }) => {
        const body = data ? (JSON.parse(data) as Record<string, unknown>) : {};

        switch (event) {
          case 'text':
            if (typeof body.text === 'string') appendAssistantText(assistantId, body.text);
            break;
          case 'a2ui': {
            const a2uiMessages = body.messages;
            if (Array.isArray(a2uiMessages) && a2uiMessages.length > 0) {
              await processor.processMessagesAsync(
                a2uiMessages as Parameters<typeof processor.processMessagesAsync>[0],
              );
            }
            break;
          }
          case 'warning':
            appendAssistantText(
              assistantId,
              `\n\n⚠️ ${typeof body.message === 'string' ? body.message : '部分内容未通过校验'}`,
            );
            break;
          case 'error':
            throw new Error(typeof body.message === 'string' ? body.message : '服务端返回错误');
          case 'done':
            break;
          default:
            break;
        }
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      appendAssistantText(assistantId, `\n\n❌ ${message}`);
    } finally {
      finishAssistant(assistantId);
      setStreaming(false);
    }
  };

  const [processor] = useState(() => {
    let proc: MessageProcessor<ReactCatalogComponent>;
    proc = new MessageProcessor<ReactCatalogComponent>(
      [basicCatalog, clarifyCatalog],
      (action: ActionPayload) => {
        void runStream(proc, {
          action,
          prompt: getLatestPrompt(),
          answersPayload: getLatestClarifyAnswers(),
        });
      },
    );
    return proc;
  });

  useEffect(() => {
    const sync = () => setSurfaces(Array.from(processor.getSurfaces().values()));
    const sub1 = processor.onSurfaceCreated(sync);
    const sub2 = processor.onSurfaceDeleted(sync);
    return () => {
      sub1.unsubscribe();
      sub2.unsubscribe();
    };
  }, [processor]);

  const handleSend = () => {
    const prompt = input.trim();
    if (!prompt || streaming) return;

    setLatestPrompt(prompt);
    setInput('');
    pushMessage('user', prompt);
    void runStream(processor, { prompt });
  };

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-2xl flex-col px-4 py-10 text-slate-800">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          A2UI Clarification Chat
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          流式回复 · 交互式澄清卡片 · Streamdown 渲染
        </p>
      </header>

      <div className="mb-5 flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleSend();
          }}
          placeholder="试试输入：帮我做一个电商项目"
          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10"
        />
        <button
          onClick={handleSend}
          disabled={streaming}
          className="shrink-0 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-wait disabled:bg-blue-400"
        >
          {streaming ? '生成中…' : '发送'}
        </button>
      </div>

      <div className="mb-5 flex flex-col gap-2.5">
        {messages.map((message) => (
          <div
            key={message.id}
            className={`rounded-xl px-4 py-3 text-sm leading-relaxed ${
              message.role === 'user'
                ? 'whitespace-pre-wrap bg-blue-50 text-slate-800'
                : 'bg-white text-slate-700 ring-1 ring-slate-200'
            }`}
          >
            <div
              className={`mb-1 text-xs font-semibold ${
                message.role === 'user' ? 'text-blue-700' : 'text-slate-500'
              }`}
            >
              {message.role === 'user' ? '我' : '助手'}
            </div>
            {message.role === 'user' ? (
              message.text
            ) : message.text ? (
              <Streamdown
                className="text-sm"
                plugins={streamdownPlugins}
                caret="block"
                isAnimating={message.pending}
              >
                {message.text}
              </Streamdown>
            ) : null}
            {message.pending && !message.text && (
              <span className="inline-block animate-pulse text-slate-400">正在思考…</span>
            )}
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-4">
        {surfaces.map((surface) => (
          <A2uiSurface key={surface.id} surface={surface} />
        ))}
      </div>
    </div>
  );
}