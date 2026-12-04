// web/src/api.ts
export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ClarifyAnswers {
  answers?: Record<string, string[]>;
  skipped?: Record<string, boolean>;
}

export interface MessagePayload {
  a2uiMessages?: unknown[];
  resolved?: boolean;
  abandoned?: boolean;
  answers?: ClarifyAnswers;
}

export interface StoredMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  payload: MessagePayload | null;
  createdAt: string;
}

export interface ConversationDetail extends ConversationSummary {
  messages: StoredMessage[];
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    let detail = '';
    try {
      const body = (await response.json()) as { error?: string };
      detail = body.error ?? '';
    } catch {
      detail = await response.text().catch(() => '');
    }
    throw new Error(detail || `请求失败（${response.status}）`);
  }
  return (await response.json()) as T;
}

export async function listConversations(): Promise<ConversationSummary[]> {
  const data = await request<{ conversations: ConversationSummary[] }>('/api/conversations');
  return data.conversations;
}

export async function getConversation(id: string): Promise<ConversationDetail> {
  const data = await request<{ conversation: ConversationDetail }>(`/api/conversations/${id}`);
  return data.conversation;
}

export async function deleteConversation(id: string): Promise<void> {
  await request<{ ok: true }>(`/api/conversations/${id}`, { method: 'DELETE' });
}

export async function renameConversation(id: string, title: string): Promise<void> {
  await request<{ ok: true }>(`/api/conversations/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
}