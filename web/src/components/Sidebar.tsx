// web/src/components/Sidebar.tsx
import type { ConversationSummary } from '../api';
import { MenuIcon, MessageIcon, PlusIcon, TrashIcon, XIcon } from './icons';

interface SidebarProps {
  conversations: ConversationSummary[];
  activeId: string | null;
  open: boolean;
  loading: boolean;
  historyError: string | null;
  onClose: () => void;
  onNewChat: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}

function groupLabel(isoDate: string): string {
  const date = new Date(isoDate);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfYesterday = new Date(startOfToday);
  startOfYesterday.setDate(startOfYesterday.getDate() - 1);

  if (date >= startOfToday) return '今天';
  if (date >= startOfYesterday) return '昨天';

  const sevenDaysAgo = new Date(startOfToday);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  if (date >= sevenDaysAgo) return '最近 7 天';

  return '更早';
}

function groupConversations(conversations: ConversationSummary[]) {
  const groups = new Map<string, ConversationSummary[]>();
  for (const conversation of conversations) {
    const label = groupLabel(conversation.updatedAt);
    const bucket = groups.get(label);
    if (bucket) bucket.push(conversation);
    else groups.set(label, [conversation]);
  }
  return Array.from(groups.entries());
}

export function Sidebar({
  conversations,
  activeId,
  open,
  loading,
  historyError,
  onClose,
  onNewChat,
  onSelect,
  onDelete,
}: SidebarProps) {
  return (
    <>
      {open && (
        <button
          type="button"
          aria-label="关闭侧边栏"
          className="fixed inset-0 z-30 bg-slate-900/30 backdrop-blur-sm md:hidden"
          onClick={onClose}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-slate-200 bg-slate-50 transition-transform duration-200 md:static md:z-auto md:w-64 md:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-14 shrink-0 items-center gap-2.5 px-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-sm font-bold text-white shadow-sm">
            A
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-slate-900">A2UI Chat</div>
            <div className="truncate text-[11px] text-slate-400">澄清式 AI 助手</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 md:hidden"
            aria-label="关闭侧边栏"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="px-3 pb-3">
          <button
            type="button"
            onClick={onNewChat}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-blue-700 active:bg-blue-800"
          >
            <PlusIcon className="h-4 w-4" />
            新对话
          </button>
        </div>

        {historyError && (
          <div className="mx-3 mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-700">
            {historyError}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {loading && conversations.length === 0 ? (
            <div className="space-y-2 px-1 pt-2">
              {[0, 1, 2].map((index) => (
                <div key={index} className="h-9 animate-pulse rounded-lg bg-slate-200/70" />
              ))}
            </div>
          ) : conversations.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <MenuIcon className="h-5 w-5 text-slate-300" />
              <p className="text-xs text-slate-400">还没有历史对话</p>
            </div>
          ) : (
            groupConversations(conversations).map(([label, items]) => (
              <div key={label} className="mb-2">
                <div className="px-2 pb-1 pt-2 text-[11px] font-medium text-slate-400">
                  {label}
                </div>
                <div className="space-y-0.5">
                  {items.map((conversation) => {
                    const active = conversation.id === activeId;
                    return (
                      <div
                        key={conversation.id}
                        className={`group flex items-center gap-2 rounded-lg px-2 py-2 transition ${
                          active
                            ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200'
                            : 'text-slate-600 hover:bg-slate-200/60'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelect(conversation.id)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          title={conversation.title}
                        >
                          <MessageIcon
                            className={`h-4 w-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`}
                          />
                          <span className="truncate text-[13px]">{conversation.title}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(conversation.id)}
                          className="shrink-0 rounded-md p-1 text-slate-400 opacity-0 transition hover:bg-red-50 hover:text-red-600 focus:opacity-100 group-hover:opacity-100"
                          aria-label={`删除对话：${conversation.title}`}
                          title="删除对话"
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="shrink-0 border-t border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            <span
              className={`h-1.5 w-1.5 rounded-full ${historyError ? 'bg-amber-500' : 'bg-emerald-500'}`}
            />
            {historyError ? '历史记录未连接' : '历史记录已同步'}
          </div>
        </div>
      </aside>
    </>
  );
}