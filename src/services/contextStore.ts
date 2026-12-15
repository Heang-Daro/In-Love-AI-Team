import { pool } from '../db/database.js';
import { ContextMessage, ConversationSettings } from '../types/webhook.js';

const memEvents = new Set<string>();
const memSettings = new Map<string, ConversationSettings>();
const memMessages = new Map<string, ContextMessage[]>();

export async function claimIncomingEvent(
  eventId: string,
  conversationId: string,
  senderId: string,
): Promise<boolean> {
  if (!pool) {
    if (memEvents.has(eventId)) return false;
    memEvents.add(eventId);
    return true;
  }

  const res = await pool.query(
    `INSERT INTO ai_message_events (external_event_id, conversation_id, sender_id, status)
     VALUES ($1, $2, $3, 'PROCESSING')
     ON CONFLICT (external_event_id) DO UPDATE
       SET status = 'PROCESSING'
       WHERE ai_message_events.status = 'FAILED'
     RETURNING external_event_id`,
    [eventId, conversationId, senderId],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function markEventStatus(eventId: string, status: 'PROCESSED' | 'SILENT' | 'FAILED'): Promise<void> {
  if (!pool) return;
  await pool.query(
    `UPDATE ai_message_events SET status = $2 WHERE external_event_id = $1`,
    [eventId, status],
  );
}

export async function getOrCreateConversationSettings(
  conversationId: string,
  conversationType: 'PRIVATE' | 'GROUP',
): Promise<ConversationSettings> {
  if (!pool) {
    const existing = memSettings.get(conversationId);
    if (existing) return existing;
    const created: ConversationSettings = {
      conversationId,
      conversationType,
      enabled: true,
      adaptiveMode: true,
      lastBotReplyAt: null,
    };
    memSettings.set(conversationId, created);
    return created;
  }

  await pool.query(
    `INSERT INTO ai_conversation_settings (conversation_id, conversation_type)
     VALUES ($1, $2)
     ON CONFLICT (conversation_id) DO NOTHING`,
    [conversationId, conversationType],
  );

  const res = await pool.query(
    `SELECT conversation_id, conversation_type, enabled, adaptive_mode, last_bot_reply_at
     FROM ai_conversation_settings WHERE conversation_id = $1`,
    [conversationId],
  );
  const row = res.rows[0];
  return {
    conversationId: row.conversation_id,
    conversationType: row.conversation_type,
    enabled: row.enabled,
    adaptiveMode: row.adaptive_mode,
    lastBotReplyAt: row.last_bot_reply_at ? new Date(row.last_bot_reply_at) : null,
  };
}

export async function updateConversationSettings(
  conversationId: string,
  patch: Partial<Pick<ConversationSettings, 'enabled' | 'adaptiveMode' | 'lastBotReplyAt'>>,
): Promise<void> {
  if (!pool) {
    const current = memSettings.get(conversationId);
    if (current) {
      if (patch.enabled !== undefined) current.enabled = patch.enabled;
      if (patch.adaptiveMode !== undefined) current.adaptiveMode = patch.adaptiveMode;
      if (patch.lastBotReplyAt !== undefined) current.lastBotReplyAt = patch.lastBotReplyAt;
    }
    return;
  }

  await pool.query(
    `UPDATE ai_conversation_settings
     SET enabled = COALESCE($2, enabled),
         adaptive_mode = COALESCE($3, adaptive_mode),
         last_bot_reply_at = COALESCE($4, last_bot_reply_at),
         updated_at = NOW()
     WHERE conversation_id = $1`,
    [
      conversationId,
      patch.enabled ?? null,
      patch.adaptiveMode ?? null,
      patch.lastBotReplyAt ?? null,
    ],
  );
}

export async function appendContextMessage(conversationId: string, msg: ContextMessage): Promise<void> {
  if (!pool) {
    const list = memMessages.get(conversationId) || [];
    list.push(msg);
    memMessages.set(conversationId, list.slice(-30));
    return;
  }

  await pool.query(
    `INSERT INTO ai_context_messages (conversation_id, message_id, sender_id, sender_name, is_bot, content, sent_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [conversationId, msg.messageId, msg.senderId, msg.senderName, msg.isBot, msg.content, msg.sentAt],
  );
}

export async function getRecentContextMessages(
  conversationId: string,
  limit: number,
): Promise<ContextMessage[]> {
  if (!pool) {
    const list = memMessages.get(conversationId) || [];
    return list.slice(-limit);
  }

  const res = await pool.query(
    `SELECT message_id, sender_id, sender_name, is_bot, content, sent_at
     FROM ai_context_messages
     WHERE conversation_id = $1
     ORDER BY sent_at DESC
     LIMIT $2`,
    [conversationId, limit],
  );
  return res.rows
    .map((r) => ({
      messageId: r.message_id,
      senderId: r.sender_id,
      senderName: r.sender_name,
      isBot: r.is_bot,
      content: r.content,
      sentAt: new Date(r.sent_at),
    }))
    .reverse();
}

export async function logAiInteraction(params: {
  conversationId: string;
  userId: string;
  inputMessageId: string;
  decision: string;
  intent: string;
  reason: string;
  responseText: string | null;
}): Promise<void> {
  if (!pool) return;
  await pool.query(
    `INSERT INTO ai_interactions (conversation_id, user_id, input_message_id, decision, intent, reason, response_text)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      params.conversationId,
      params.userId,
      params.inputMessageId,
      params.decision,
      params.intent,
      params.reason,
      params.responseText,
    ],
  );
}
