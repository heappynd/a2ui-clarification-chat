// server/db.ts
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { Pool as PgPool, QueryResult, QueryResultRow } from 'pg';

const { Pool } = pg;

const DEFAULT_DATABASE_URL = 'postgres://a2ui:a2ui@localhost:5433/a2ui';
const MAX_HISTORY_MESSAGES = 20;

let pool: PgPool | null = null;
let ready = false;
let initPromise: Promise<void> | null = null;

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  payload: Record<string, unknown> | null;
  createdAt: string;
}

export interface ConversationDetail extends ConversationSummary {
  messages: StoredMessage[];
}

export interface LlmHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface ConversationRow extends QueryResultRow {
  id: string;
  title: string;
  created_at: Date;
  updated_at: Date;
}

interface MessageRow extends QueryResultRow {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  payload: Record<string, unknown> | null;
  created_at: Date;
}

function mapConversation(row: ConversationRow): ConversationSummary {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function mapMessage(row: MessageRow): StoredMessage {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    payload: row.payload,
    createdAt: row.created_at.toISOString(),
  };
}

function redactDatabaseUrl(url: string): string {
  return url.replace(/:\/\/[^@]*@/, '://***@');
}

async function query<T extends QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  if (!pool || !ready) {
    throw new Error('DATABASE_UNAVAILABLE');
  }
  return pool.query<T>(text, params);
}

/**
 * 数据库连接是异步且可能晚于服务端启动的（例如 Docker 容器还在初始化），
 * 所以这里带重试。失败后不阻塞聊天，只关闭历史记录功能。
 */
export function initDb(): Promise<void> {
  if (!initPromise) initPromise = connectWithRetry();
  return initPromise;
}

async function connectWithRetry(): Promise<void> {
  const url = process.env.DATABASE_URL || DEFAULT_DATABASE_URL;

  for (let attempt = 1; attempt <= 15; attempt += 1) {
    try {
      pool = new Pool({
        connectionString: url,
        max: 10,
        connectionTimeoutMillis: 3_000,
      });
      await pool.query('SELECT 1');
      await pool.query(`
        CREATE TABLE IF NOT EXISTS conversations (
          id uuid PRIMARY KEY,
          title text NOT NULL DEFAULT '新对话',
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS messages (
          id bigserial PRIMARY KEY,
          conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
          role text NOT NULL CHECK (role IN ('user', 'assistant')),
          content text NOT NULL DEFAULT '',
          payload jsonb,
          created_at timestamptz NOT NULL DEFAULT now()
        );

        CREATE INDEX IF NOT EXISTS messages_conversation_id_idx
          ON messages (conversation_id, id);
      `);
      ready = true;
      console.log(`[db] PostgreSQL 已连接：${redactDatabaseUrl(url)}`);
      return;
    } catch (err) {
      await pool?.end().catch(() => undefined);
      pool = null;

      if (attempt === 1) {
        console.warn(
          `[db] 正在等待 PostgreSQL：${redactDatabaseUrl(url)}（请确认已执行 docker compose up -d）`,
        );
      }
      if (attempt === 15) {
        console.error('[db] 无法连接数据库，历史记录功能已禁用，聊天仍可使用。');
        console.error(err);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
}

export function isDbReady(): boolean {
  return ready;
}

export function titleFromPrompt(prompt: string): string {
  const oneLine = prompt.replace(/\s+/g, ' ').trim();
  if (!oneLine) return '新对话';
  return oneLine.length > 30 ? `${oneLine.slice(0, 30)}…` : oneLine;
}

export async function listConversations(limit = 100): Promise<ConversationSummary[]> {
  const result = await query<ConversationRow>(
    `SELECT id, title, created_at, updated_at
       FROM conversations
      ORDER BY updated_at DESC
      LIMIT $1`,
    [limit],
  );
  return result.rows.map(mapConversation);
}

export async function createConversation(title: string): Promise<ConversationSummary> {
  const result = await query<ConversationRow>(
    `INSERT INTO conversations (id, title)
     VALUES ($1, $2)
     RETURNING id, title, created_at, updated_at`,
    [randomUUID(), titleFromPrompt(title)],
  );
  return mapConversation(result.rows[0]);
}

export async function findConversation(id: string): Promise<ConversationSummary | null> {
  const result = await query<ConversationRow>(
    `SELECT id, title, created_at, updated_at
       FROM conversations
      WHERE id = $1`,
    [id],
  );
  const row = result.rows[0];
  return row ? mapConversation(row) : null;
}

export async function getConversationDetail(id: string): Promise<ConversationDetail | null> {
  const conversation = await findConversation(id);
  if (!conversation) return null;

  const result = await query<MessageRow>(
    `SELECT id::text AS id, role, content, payload, created_at
       FROM messages
      WHERE conversation_id = $1
      ORDER BY id ASC`,
    [id],
  );

  return { ...conversation, messages: result.rows.map(mapMessage) };
}

export async function deleteConversation(id: string): Promise<boolean> {
  const result = await query(`DELETE FROM conversations WHERE id = $1`, [id]);
  return (result.rowCount ?? 0) > 0;
}

export async function renameConversation(id: string, title: string): Promise<boolean> {
  const nextTitle = title.trim();
  if (!nextTitle) return false;
  const result = await query(
    `UPDATE conversations
        SET title = $2, updated_at = now()
      WHERE id = $1`,
    [id, nextTitle.slice(0, 120)],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function addMessage(
  conversationId: string,
  role: 'user' | 'assistant',
  content: string,
  payload: Record<string, unknown> | null = null,
): Promise<StoredMessage | null> {
  const result = await query<MessageRow>(
    `INSERT INTO messages (conversation_id, role, content, payload)
     VALUES ($1, $2, $3, $4)
     RETURNING id::text AS id, role, content, payload, created_at`,
    [conversationId, role, content, payload ? JSON.stringify(payload) : null],
  );

  await query(`UPDATE conversations SET updated_at = now() WHERE id = $1`, [conversationId]);

  const row = result.rows[0];
  return row ? mapMessage(row) : null;
}

/** 只在会话仍是默认标题时，用第一条用户消息生成标题。 */
export async function touchConversationTitle(id: string, prompt: string): Promise<void> {
  await query(
    `UPDATE conversations
        SET title = $2, updated_at = now()
      WHERE id = $1 AND (title = '新对话' OR title = '')`,
    [id, titleFromPrompt(prompt)],
  );
}

/**
 * 用户确认澄清卡片后，把未处理的卡片标记为已解决，并记录用户的选择。
 * 传入 answers 时代表用户确认；不传代表用户直接发了新问题，卡片按“已跳过”保留。
 * 卡片会留在消息里，刷新后仍能以只读摘要展示。
 */
export async function resolveClarifications(
  conversationId: string,
  answers?: Record<string, unknown> | null,
): Promise<void> {
  const key = answers ? 'answers' : 'abandoned';
  const value = answers ? JSON.stringify(answers) : 'true';

  await query(
    `WITH latest AS (
       SELECT id
         FROM messages
        WHERE conversation_id = $1
          AND payload IS NOT NULL
          AND payload ? 'a2uiMessages'
          AND COALESCE((payload->>'resolved')::boolean, false) = false
        ORDER BY id DESC
        LIMIT 1
     )
     UPDATE messages
        SET payload = jsonb_set(payload, ARRAY[$2::text], $3::jsonb, true)
      WHERE id IN (SELECT id FROM latest)`,
    [conversationId, key, value],
  );

  await query(
    `UPDATE messages
        SET payload = jsonb_set(payload, '{resolved}', 'true'::jsonb, true)
      WHERE conversation_id = $1
        AND payload IS NOT NULL
        AND payload ? 'a2uiMessages'
        AND COALESCE((payload->>'resolved')::boolean, false) = false`,
    [conversationId],
  );
}

/** 取最近若干条有正文的消息作为多轮上下文。 */
export async function loadHistory(
  conversationId: string,
  limit = MAX_HISTORY_MESSAGES,
): Promise<LlmHistoryMessage[]> {
  const result = await query<Pick<MessageRow, 'role' | 'content'> & QueryResultRow>(
    `SELECT role, content
       FROM messages
      WHERE conversation_id = $1 AND content <> ''
      ORDER BY id DESC
      LIMIT $2`,
    [conversationId, limit],
  );

  return result.rows.reverse().map((row) => ({ role: row.role, content: row.content }));
}