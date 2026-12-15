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
  id UUID PRIMARY KEY,
  conversation_id VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'PROPOSED',
  created_by VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_tasks_conv
  ON ai_tasks (conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_task_members (
  task_id UUID NOT NULL REFERENCES ai_tasks(id) ON DELETE CASCADE,
  user_id VARCHAR(64) NOT NULL,
  user_name VARCHAR(120),
  status VARCHAR(24) NOT NULL DEFAULT 'PROPOSED',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (task_id, user_id)
);

CREATE TABLE IF NOT EXISTS ai_agent_jobs (
  id UUID PRIMARY KEY,
  conversation_id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64),
  job_type VARCHAR(32) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'AWAITING_APPROVAL',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  result_data JSONB,
  error_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_webhook_jobs (
  update_id VARCHAR(128) PRIMARY KEY,
  payload_json JSONB NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 4,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_webhook_jobs_due
  ON ai_webhook_jobs (status, next_attempt_at);
`;

export async function ensureAiSchema(): Promise<void> {
  if (!pool) {
    console.warn('[DB] DATABASE_URL is not set — running with in-memory context only');
    return;
  }

  // Upgrade legacy BIGSERIAL ai_tasks / ai_agent_jobs tables if they were created before UUID alignment
  const legacyCheck = await pool.query<{ data_type: string }>(
    `SELECT data_type FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'ai_tasks' AND column_name = 'id'
     LIMIT 1`,
  );
  if (legacyCheck.rows[0]?.data_type === 'bigint') {
    console.warn('[DB] Upgrading legacy BIGSERIAL ai_tasks/ai_task_members/ai_agent_jobs tables to UUID schema');
    await pool.query('DROP TABLE IF EXISTS ai_task_members, ai_tasks, ai_agent_jobs CASCADE');
  }

  await pool.query(SCHEMA_SQL);
  console.log('[DB] PostgreSQL AI schema verified');
}
