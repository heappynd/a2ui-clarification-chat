// web/src/App.tsx
import { useEffect, useRef, useState } from 'react';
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
import {
  deleteConversation,
  getConversation,
  listConversations,
  type ConversationDetail,
  type ConversationSummary,
} from './api';
import { ClarificationSummary } from './components/ClarificationSummary';
import { ClarificationWizard } from './components/ClarificationWizard';
import { MenuIcon, PlusIcon, SendIcon, SparkIcon, StopIcon } from './components/icons';
import { Sidebar } from './components/Sidebar';
import {
  clarificationFromA2ui,
  clarificationFromPayload,
  type ClarificationCardData,
} from './clarify-card';
import { getLatestClarifyAnswers, getLatestPrompt, setLatestPrompt } from './clarify-bridge';
import { streamSse } from './sse';

injectBasicCatalogStyles();
setMarkdownRenderer(renderMarkdown);

const STORAGE_KEY = 'a2ui:active-conversation';
const streamdownPlugins = { code, mermaid, cjk };

const clarifyCatalog = new Catalog<ReactCatalogComponent>(
  CLARIFY_CATALOG_ID,
  '1.0',
  [ClarificationWizard],
);

// A2UI 卡片的 action 回调在组件外创建，通过这个桥接器调到最新的流式函数
const streamBridge: { run: ((payload: Record<string, unknown>) => void) | null } = {
  run: null,
};

// 每次清空卡片时换一个新的 processor，避免直接删除 surface 时 lit 组件更新竞态
const createProcessor = () =>
  new MessageProcessor<ReactCatalogComponent>(
    [basicCatalog, clarifyCatalog],
    (action: ActionPayload) => {
      streamBridge.run?.({
        action,
        prompt: getLatestPrompt(),
        answersPayload: getLatestClarifyAnswers(),
      });
    },
  );

type ChatRole = 'user' | 'assistant';

interface ChatMessage {
  id: string;
  role: ChatRole;
  text: string;
  pending: boolean;
  clarification?: ClarificationCardData;
}

const SUGGESTIONS = [
  { title: '做一个电商项目', hint: '品类、模块、技术栈' },
  { title: '设计一个个人博客', hint: '风格、内容、部署方式' },
  { title: '制定一份学习计划', hint: '目标、周期、基础水平' },
  { title: '规划一次产品改版', hint: '目标用户、核心问题' },
];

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
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationIdState] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loadingConversation, setLoadingConversation] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const conversationIdRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const setActiveConversationId = (id: string | null) => {
    conversationIdRef.current = id;
    setActiveConversationIdState(id);
    try {
      if (id) localStorage.setItem(STORAGE_KEY, id);
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      // localStorage 不可用时忽略即可
    }
  };

  const [processor, setProcessor] = useState(createProcessor);
  const processorRef = useRef(processor);

  useEffect(() => {
    const sync = () => setSurfaces(Array.from(processor.getSurfaces().values()));
    const sub1 = processor.onSurfaceCreated(sync);
    const sub2 = processor.onSurfaceDeleted(sync);
    return () => {
      sub1.unsubscribe();
      sub2.unsubscribe();
    };
  }, [processor]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, surfaces, streaming]);

  const clearSurfaces = () => {
    const next = createProcessor();
    processorRef.current = next;
    setProcessor(next);
    setSurfaces([]);
  };

  const applyConversation = (conversation: ConversationDetail) => {
    clearSurfaces();
    setMessages(
      conversation.messages.map((message) => ({
        id: `db-${message.id}`,
        role: message.role,
        text: message.content,
        pending: false,
        clarification:
          message.role === 'assistant'
            ? clarificationFromPayload(message.payload) ?? undefined
            : undefined,
      })),
    );
    setActiveConversationId(conversation.id);

    const lastUser = [...conversation.messages].reverse().find((message) => message.role === 'user');
    if (lastUser?.content) setLatestPrompt(lastUser.content);

    // 刷新后恢复还没确认的交互卡片；已确认的卡片以只读摘要显示
    for (const message of conversation.messages) {
      const a2uiMessages = message.payload?.a2uiMessages;
      if (
        message.role === 'assistant' &&
        Array.isArray(a2uiMessages) &&
        a2uiMessages.length > 0 &&
        !message.payload?.resolved
      ) {
        void processorRef.current
          .processMessagesAsync(
            a2uiMessages as Parameters<typeof processorRef.current.processMessagesAsync>[0],
          )
          .then(() =>
            setSurfaces(Array.from(processorRef.current.getSurfaces().values())),
          )
          .catch((err) => console.error('[a2ui] 恢复澄清卡片失败：', err));
      }
    }
  };

  const refreshConversations = async () => {
    try {
      const list = await listConversations();
      setConversations(list);
      setHistoryError(null);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : '无法读取历史记录');
    }
  };

  // 首次加载：拉取会话列表，并恢复上次打开（或最近一次）的对话
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoadingConversation(true);
      try {
        const list = await listConversations();
        if (cancelled) return;
        setConversations(list);

        let stored: string | null = null;
        try {
          stored = localStorage.getItem(STORAGE_KEY);
        } catch {
          stored = null;
        }
        const target =
          stored && list.some((c) => c.id === stored) ? stored : (list[0]?.id ?? null);

        if (target) {
          const conversation = await getConversation(target);
          if (!cancelled) applyConversation(conversation);
        } else {
          setActiveConversationId(null);
        }
      } catch (err) {
        if (!cancelled) {
          setHistoryError(err instanceof Error ? err.message : '无法读取历史记录');
        }
      } finally {
        if (!cancelled) setLoadingConversation(false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // 只在首次挂载时执行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
        // 只有 A2UI 卡片、没有文字时也要保留，卡片需要继续展示
        if (!message.text && !message.clarification) return [];
        return [{ ...message, pending: false }];
      }),
    );
  };

  const runStream = async (payload: Record<string, unknown>) => {
    if (streaming) return;

    // 用户点“确认并生成回答”：把当前交互卡片就地转成只读摘要
    const action = payload.action as { name?: string } | undefined;
    if (action?.name === 'submit_clarification') {
      const answersPayload = (payload.answersPayload ?? getLatestClarifyAnswers()) as {
        answers?: Record<string, string[]>;
        skipped?: Record<string, boolean>;
      };
      setMessages((prev) => {
        let target = -1;
        prev.forEach((message, index) => {
          if (message.clarification && !message.clarification.resolved) target = index;
        });
        if (target === -1) return prev;
        return prev.map((message, index) => {
          if (index !== target || !message.clarification) return message;
          return {
            ...message,
            clarification: {
              ...message.clarification,
              resolved: true,
              answers: answersPayload.answers ?? {},
              skipped: answersPayload.skipped ?? {},
            },
          };
        });
      });
    }

    const assistantId = pushPendingAssistant();
    setStreaming(true);
    setHistoryError(null);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamSse(
        '/api/chat',
        { ...payload, conversationId: conversationIdRef.current },
        async ({ event, data }) => {
          const body = data ? (JSON.parse(data) as Record<string, unknown>) : {};

          switch (event) {
            case 'meta': {
              if (typeof body.conversationId === 'string') {
                const id = body.conversationId;
                const title = typeof body.title === 'string' ? body.title : '新对话';
                setActiveConversationId(id);
                setConversations((prev) => {
                  const now = new Date().toISOString();
                  if (prev.some((item) => item.id === id)) {
                    return prev.map((item) => (item.id === id ? { ...item, title } : item));
                  }
                  return [
                    { id, title, createdAt: now, updatedAt: now },
                    ...prev,
                  ];
                });
                void refreshConversations();
              }
              break;
            }
            case 'text':
              if (typeof body.text === 'string') appendAssistantText(assistantId, body.text);
              break;
            case 'a2ui': {
              const a2uiMessages = body.messages;
              if (Array.isArray(a2uiMessages) && a2uiMessages.length > 0) {
                await processorRef.current.processMessagesAsync(
                  a2uiMessages as Parameters<typeof processorRef.current.processMessagesAsync>[0],
                );
                setSurfaces(Array.from(processorRef.current.getSurfaces().values()));

                const card = clarificationFromA2ui(a2uiMessages);
                if (card) {
                  setMessages((prev) =>
                    prev.map((message) =>
                      message.id === assistantId ? { ...message, clarification: card } : message,
                    ),
                  );
                }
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
        },
        controller.signal,
      );
    } catch (err) {
      if (controller.signal.aborted) {
        appendAssistantText(assistantId, '\n\n_已停止生成_');
      } else {
        const message = err instanceof Error ? err.message : String(err);
        appendAssistantText(assistantId, `\n\n❌ ${message}`);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      finishAssistant(assistantId);
      setStreaming(false);
      void refreshConversations();
    }
  };

  useEffect(() => {
    streamBridge.run = (payload) => {
      void runStream(payload);
    };
  });

  const handleSend = (value?: string) => {
    const prompt = (value ?? input).trim();
    if (!prompt || streaming) return;

    setLatestPrompt(prompt);
    setInput('');
    // 用户没确认卡片、直接发了新问题：旧卡片就地转成“已跳过”并保留
    setMessages((prev) =>
      prev.map((message) =>
        message.clarification && !message.clarification.resolved
          ? {
              ...message,
              clarification: { ...message.clarification, resolved: true, abandoned: true },
            }
          : message,
      ),
    );
    clearSurfaces();
    pushMessage('user', prompt);
    setSidebarOpen(false);
    void runStream({ prompt });
  };

  const handleNewChat = () => {
    abortRef.current?.abort();
    clearSurfaces();
    setMessages([]);
    setActiveConversationId(null);
    setInput('');
    setSidebarOpen(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const handleSelectConversation = async (id: string) => {
    if (id === conversationIdRef.current && !streaming) {
      setSidebarOpen(false);
      return;
    }
    abortRef.current?.abort();
    setLoadingConversation(true);
    try {
      const conversation = await getConversation(id);
      applyConversation(conversation);
      setSidebarOpen(false);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : '读取会话失败');
    } finally {
      setLoadingConversation(false);
    }
  };

  const handleDeleteConversation = async (id: string) => {
    const target = conversations.find((conversation) => conversation.id === id);
    const confirmed = window.confirm(`删除对话「${target?.title ?? '未命名'}」？此操作不可撤销。`);
    if (!confirmed) return;

    try {
      await deleteConversation(id);
      setConversations((prev) => prev.filter((conversation) => conversation.id !== id));
      if (conversationIdRef.current === id) handleNewChat();
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : '删除会话失败');
    }
  };

  const activeTitle =
    conversations.find((conversation) => conversation.id === activeConversationId)?.title ??
    '新对话';

  const visibleMessages = messages.filter((message) => {
    if (message.role === 'user') return true;
    if (message.text || message.pending) return true;
    // 未确认的交互卡片由底部 surface 渲染，这里不再留空头像
    return Boolean(message.clarification?.resolved);
  });

  return (
    <div className="flex h-dvh overflow-hidden bg-white text-slate-800">
      <Sidebar
        conversations={conversations}
        activeId={activeConversationId}
        open={sidebarOpen}
        loading={loadingConversation}
        historyError={historyError}
        onClose={() => setSidebarOpen(false)}
        onNewChat={handleNewChat}
        onSelect={(id) => void handleSelectConversation(id)}
        onDelete={(id) => void handleDeleteConversation(id)}
      />

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-200 bg-white/85 px-4 backdrop-blur">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 md:hidden"
            aria-label="打开侧边栏"
          >
            <MenuIcon className="h-5 w-5" />
          </button>

          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-slate-900">{activeTitle}</div>
            <div className="truncate text-[11px] text-slate-400">
              {streaming ? '正在生成回答…' : 'A2UI 澄清 · Streamdown 渲染'}
            </div>
          </div>

          <button
            type="button"
            onClick={handleNewChat}
            className="ml-auto hidden items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 sm:flex"
          >
            <PlusIcon className="h-3.5 w-3.5" />
            新对话
          </button>
        </header>

        <div ref={scrollRef} className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
            {loadingConversation ? (
              <div className="space-y-5 py-10">
                <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200" />
                <div className="ml-auto h-16 w-2/3 animate-pulse rounded-2xl bg-slate-100" />
                <div className="h-24 w-full animate-pulse rounded-2xl bg-slate-100" />
              </div>
            ) : visibleMessages.length === 0 && surfaces.length === 0 ? (
              <div className="flex min-h-[55vh] flex-col items-center justify-center text-center">
                <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 text-2xl font-bold text-white shadow-lg shadow-blue-500/20">
                  A
                </div>
                <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
                  今天想聊点什么？
                </h1>
                <p className="mt-2 max-w-md text-sm leading-6 text-slate-500">
                  提出需求后，我会先用澄清卡片确认关键细节，再流式生成完整方案。
                </p>

                <div className="mt-6 grid w-full max-w-lg gap-2 sm:grid-cols-2">
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion.title}
                      type="button"
                      onClick={() => handleSend(suggestion.title)}
                      className="group flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-left transition hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-md"
                    >
                      <SparkIcon className="mt-0.5 h-4 w-4 shrink-0 text-blue-500" />
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-medium text-slate-800">
                          {suggestion.title}
                        </span>
                        <span className="block truncate text-[11px] text-slate-400">
                          {suggestion.hint}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                {visibleMessages.map((message) =>
                  message.role === 'user' ? (
                    <div key={message.id} className="flex justify-end">
                      <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-blue-600 px-4 py-2.5 text-[15px] leading-7 text-white shadow-sm">
                        {message.text}
                      </div>
                    </div>
                  ) : (
                    <div key={message.id} className="flex gap-3">
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-xs font-bold text-white">
                        A
                      </div>
                      <div className="min-w-0 flex-1 pt-0.5">
                        {message.text ? (
                          <Streamdown
                            className="text-[15px]"
                            plugins={streamdownPlugins}
                            caret="block"
                            isAnimating={message.pending}
                          >
                            {message.text}
                          </Streamdown>
                        ) : message.pending && surfaces.length === 0 ? (
                          <div className="flex items-center gap-2 py-1.5 text-sm text-slate-400">
                            <span className="flex items-center gap-1">
                              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-300 [animation-delay:-0.3s]" />
                              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-300 [animation-delay:-0.15s]" />
                              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-300" />
                            </span>
                            正在思考…
                          </div>
                        ) : null}

                        {message.clarification?.resolved && (
                          <div className={message.text ? 'mt-3' : ''}>
                            <ClarificationSummary card={message.clarification} />
                          </div>
                        )}
                      </div>
                    </div>
                  ),
                )}

                {surfaces.length > 0 && (
                  <div className="flex gap-3">
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-xs font-bold text-white">
                      A
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-4">
                      {surfaces.map((surface) => (
                        <A2uiSurface key={surface.id} surface={surface} />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="shrink-0 border-t border-slate-200 bg-white/85 backdrop-blur">
          <div className="mx-auto w-full max-w-3xl px-4 py-3 sm:px-6">
            <div className="flex items-end gap-2 rounded-2xl border border-slate-300 bg-white p-2 shadow-sm transition focus-within:border-blue-500 focus-within:ring-4 focus-within:ring-blue-500/10">
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="给 A2UI Chat 发送消息…"
                disabled={loadingConversation}
                className="field-sizing-content max-h-40 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-sm leading-6 text-slate-900 outline-none placeholder:text-slate-400 disabled:cursor-not-allowed"
              />
              {streaming ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white transition hover:bg-slate-700"
                  aria-label="停止生成"
                  title="停止生成"
                >
                  <StopIcon className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSend()}
                  disabled={!input.trim() || loadingConversation}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
                  aria-label="发送"
                  title="发送"
                >
                  <SendIcon className="h-4 w-4" />
                </button>
              )}
            </div>
            <p className="mt-2 text-center text-[11px] text-slate-400">
              Enter 发送 · Shift + Enter 换行 · 内容由 AI 生成，请自行甄别
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}