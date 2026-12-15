import { pool } from '../db/database.js';

export type MemoryScopeType = 'USER' | 'CONVERSATION';

export interface MemoryItem {
  id: number;
  scopeType: MemoryScopeType;
  scopeId: string;
  memoryType: string;
  content: string;
  createdAt: Date;
}

const memConsent = new Map<string, boolean>();
const memMemories: MemoryItem[] = [];
let nextMemId = 1;

export async function getUserMemoryConsent(userId: string): Promise<boolean> {
  if (!pool) {
    return memConsent.get(userId) ?? true;
  }
  const res = await pool.query(
    `SELECT memory_consent FROM ai_user_preferences WHERE user_id = $1`,
    [userId],
  );
  if (res.rowCount === 0) return true;
  return Boolean(res.rows[0].memory_consent);
}

export async function setUserMemoryConsent(userId: string, consent: boolean): Promise<void> {
  if (!pool) {
    memConsent.set(userId, consent);
    return;
  }
  await pool.query(
    `INSERT INTO ai_user_preferences (user_id, memory_consent, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (user_id) DO UPDATE
       SET memory_consent = EXCLUDED.memory_consent,
           updated_at = NOW()`,
    [userId, consent],
  );
}

/**
 * Resolves the strictly isolated memory scope for a conversation:
 * - PRIVATE chats -> USER scope (never shared with groups)
 * - GROUP chats -> CONVERSATION scope (never reads private user memories)
 */
export function resolveIsolatedMemoryScope(params: {
  conversationType: 'PRIVATE' | 'GROUP';
  conversationId: string;
  userId: string;
}): { scopeType: MemoryScopeType; scopeId: string } {
  if (params.conversationType === 'PRIVATE') {
    return { scopeType: 'USER', scopeId: params.userId };
  }
  return { scopeType: 'CONVERSATION', scopeId: params.conversationId };
}

export async function saveMemory(params: {
  scopeType: MemoryScopeType;
  scopeId: string;
  memoryType?: string;
  content: string;
  sourceMessageId?: string;
  createdBy?: string;
}): Promise<MemoryItem> {
  const clean = params.content.trim().slice(0, 500);
  const memType = (params.memoryType || 'FACT').toUpperCase();

  if (!pool) {
    const item: MemoryItem = {
      id: nextMemId++,
      scopeType: params.scopeType,
      scopeId: params.scopeId,
      memoryType: memType,
      content: clean,
      createdAt: new Date(),
    };
    memMemories.push(item);
    return item;
  }

  const res = await pool.query(
    `INSERT INTO ai_memory (scope_type, scope_id, memory_type, content, source_message_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, scope_type, scope_id, memory_type, content, created_at`,
    [params.scopeType, params.scopeId, memType, clean, params.sourceMessageId ?? null, params.createdBy ?? null],
  );
  const row = res.rows[0];
  return {
    id: Number(row.id),
    scopeType: row.scope_type,
    scopeId: row.scope_id,
    memoryType: row.memory_type,
    content: row.content,
    createdAt: new Date(row.created_at),
  };
}

export async function listScopedMemories(
  scopeType: MemoryScopeType,
  scopeId: string,
  limit = 12,
): Promise<MemoryItem[]> {
  if (!pool) {
    return memMemories
      .filter((m) => m.scopeType === scopeType && m.scopeId === scopeId)
      .slice(-limit)
      .reverse();
  }

  const res = await pool.query(
    `SELECT id, scope_type, scope_id, memory_type, content, created_at
     FROM ai_memory
     WHERE scope_type = $1 AND scope_id = $2
     ORDER BY created_at DESC
     LIMIT $3`,
    [scopeType, scopeId, limit],
  );
  return res.rows.map((r) => ({
    id: Number(r.id),
    scopeType: r.scope_type,
    scopeId: r.scope_id,
    memoryType: r.memory_type,
    content: r.content,
    createdAt: new Date(r.created_at),
  }));
}

export async function deleteScopedMemory(
  id: number,
  scopeType: MemoryScopeType,
  scopeId: string,
): Promise<boolean> {
  if (!pool) {
    const idx = memMemories.findIndex(
      (m) => m.id === id && m.scopeType === scopeType && m.scopeId === scopeId,
    );
    if (idx < 0) return false;
    memMemories.splice(idx, 1);
    return true;
  }

  const res = await pool.query(
    `DELETE FROM ai_memory WHERE id = $1 AND scope_type = $2 AND scope_id = $3`,
    [id, scopeType, scopeId],
  );
  return (res.rowCount || 0) > 0;
}
