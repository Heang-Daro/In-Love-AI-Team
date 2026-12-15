import { Pool } from 'pg';
import { env } from '../config/env.js';

export const pool = env.DATABASE_URL
  ? new Pool({
      connectionString: env.DATABASE_URL,
      ssl: env.DATABASE_URL.includes('localhost') || env.DATABASE_URL.includes('127.0.0.1')
        ? false
        : { rejectUnauthorized: false },
      max: 10,
    })
  : null;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS ai_conversation_settings (
  conversation_id VARCHAR(64) PRIMARY KEY,
  conversation_type VARCHAR(16) NOT NULL DEFAULT 'GROUP',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  adaptive_mode BOOLEAN NOT NULL DEFAULT TRUE,
  last_bot_reply_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_message_events (
  external_event_id VARCHAR(128) PRIMARY KEY,
  conversation_id VARCHAR(64) NOT NULL,
  sender_id VARCHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PROCESSING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_context_messages (
  id BIGSERIAL PRIMARY KEY,
  conversation_id VARCHAR(64) NOT NULL,
  message_id VARCHAR(64) NOT NULL,
  sender_id VARCHAR(64) NOT NULL,
  sender_name VARCHAR(120) NOT NULL,
  is_bot BOOLEAN NOT NULL DEFAULT FALSE,
  content TEXT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_context_conv_sent
  ON ai_context_messages (conversation_id, sent_at DESC);

CREATE TABLE IF NOT EXISTS ai_interactions (
  id BIGSERIAL PRIMARY KEY,
  conversation_id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  input_message_id VARCHAR(64) NOT NULL,
  decision VARCHAR(32) NOT NULL,
  intent VARCHAR(64),
  reason TEXT,
  response_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_user_preferences (
  user_id VARCHAR(64) PRIMARY KEY,
  preferred_language VARCHAR(16) NOT NULL DEFAULT 'auto',
  memory_consent BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_memory (
  id BIGSERIAL PRIMARY KEY,
  scope_type VARCHAR(16) NOT NULL,
  scope_id VARCHAR(64) NOT NULL,
  memory_type VARCHAR(24) NOT NULL DEFAULT 'FACT',
  content TEXT NOT NULL,
  source_message_id VARCHAR(64),
  created_by VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_memory_scope
  ON ai_memory (scope_type, scope_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_tasks (
  id BIGSERIAL PRIMARY KEY,
  conversation_id VARCHAR(64) NOT NULL,
  created_by VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'TODO',
  priority VARCHAR(16) NOT NULL DEFAULT 'MEDIUM',
  due_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_tasks_conv
  ON ai_tasks (conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_task_members (
  id BIGSERIAL PRIMARY KEY,
  task_id BIGINT NOT NULL REFERENCES ai_tasks(id) ON DELETE CASCADE,
  user_id VARCHAR(64) NOT NULL,
  assignee_name VARCHAR(120) NOT NULL,
  assignment_status VARCHAR(24) NOT NULL DEFAULT 'PROPOSED',
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_ai_task_member UNIQUE (task_id, user_id)
);

CREATE TABLE IF NOT EXISTS ai_agent_jobs (
  id BIGSERIAL PRIMARY KEY,
  conversation_id VARCHAR(64) NOT NULL,
  requested_by VARCHAR(64) NOT NULL,
  job_type VARCHAR(32) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'AWAITING_APPROVAL',
  input_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  result_data JSONB,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
`;

export async function ensureAiSchema(): Promise<void> {
  if (!pool) {
    console.warn('[DB] DATABASE_URL is not set — running with in-memory context only');
    return;
  }
  await pool.query(SCHEMA_SQL);
  console.log('[DB] PostgreSQL AI schema verified');
}
