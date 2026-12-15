import { pool } from '../db/database.js';
import type { ChatInLoveWebhookPayload } from '../types/webhook.js';
import { processIncomingWebhook } from './aiOrchestrator.js';

const memoryQueue: ChatInLoveWebhookPayload[] = [];
let draining = false;
let workerTimer: NodeJS.Timeout | null = null;

function computeBackoffSeconds(attempts: number): number {
  return Math.min(300, 10 * Math.pow(3, Math.max(0, attempts - 1)));
}

export async function enqueueWebhookJob(payload: ChatInLoveWebhookPayload): Promise<void> {
  if (!pool) {
    memoryQueue.push(payload);
    setImmediate(() => {
      void drainWebhookQueue();
    });
    return;
  }

  await pool.query(
    `INSERT INTO ai_webhook_jobs (update_id, payload_json, status, attempts, next_attempt_at, created_at, updated_at)
     VALUES ($1, $2::jsonb, 'PENDING', 0, NOW(), NOW(), NOW())
     ON CONFLICT (update_id) DO NOTHING`,
    [payload.updateId, JSON.stringify(payload)],
  );

  setImmediate(() => {
    void drainWebhookQueue();
  });
}

async function processNextDbJob(): Promise<boolean> {
  if (!pool) return false;

  const client = await pool.connect();
  let job: { update_id: string; payload_json: ChatInLoveWebhookPayload; attempts: number; max_attempts: number } | null = null;

  try {
    await client.query('BEGIN');
    const res = await client.query<{
      update_id: string;
      payload_json: ChatInLoveWebhookPayload;
      attempts: number;
      max_attempts: number;
    }>(
      `SELECT update_id, payload_json, attempts, max_attempts
       FROM ai_webhook_jobs
       WHERE (status IN ('PENDING', 'RETRY') AND next_attempt_at <= NOW())
          OR (status = 'PROCESSING' AND updated_at < NOW() - INTERVAL '2 minutes')
       ORDER BY created_at ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`,
    );

    if (res.rows.length > 0) {
      job = res.rows[0];
      await client.query(
        `UPDATE ai_webhook_jobs
         SET status = 'PROCESSING', attempts = attempts + 1, updated_at = NOW()
         WHERE update_id = $1`,
        [job.update_id],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  if (!job) return false;

  const nextAttemptNumber = job.attempts + 1;
  try {
    await processIncomingWebhook(job.payload_json);
    await pool.query(
      `UPDATE ai_webhook_jobs
       SET status = 'COMPLETED', last_error = NULL, updated_at = NOW()
       WHERE update_id = $1`,
      [job.update_id],
    );
  } catch (error) {
    const errText = error instanceof Error ? error.message : String(error);
    const exhausted = nextAttemptNumber >= job.max_attempts;
    const delaySeconds = computeBackoffSeconds(nextAttemptNumber);
    await pool.query(
      `UPDATE ai_webhook_jobs
       SET status = $2,
           last_error = $3,
           next_attempt_at = NOW() + ($4 * INTERVAL '1 second'),
           updated_at = NOW()
       WHERE update_id = $1`,
      [job.update_id, exhausted ? 'DEAD_LETTER' : 'RETRY', errText.slice(0, 500), delaySeconds],
    );
    console.error(
      `[WebhookQueue] Job ${job.update_id} failed (attempt ${nextAttemptNumber}/${job.max_attempts}): ${errText}`,
    );
  }

  return true;
}

export async function drainWebhookQueue(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    if (!pool) {
      while (memoryQueue.length > 0) {
        const next = memoryQueue.shift();
        if (next) {
          await processIncomingWebhook(next);
        }
      }
      return;
    }

    while (await processNextDbJob()) {
      // keep draining due jobs
    }
  } catch (error) {
    console.error('[WebhookQueue] Worker drain error:', error);
  } finally {
    draining = false;
  }
}

export function startWebhookWorker(): void {
  if (workerTimer) return;
  void drainWebhookQueue();
  workerTimer = setInterval(() => {
    void drainWebhookQueue();
  }, 5_000);
  workerTimer.unref();
}
