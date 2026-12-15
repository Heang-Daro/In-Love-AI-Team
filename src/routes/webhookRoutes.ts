import crypto from 'node:crypto';
import { Router, Request, Response } from 'express';
import { env } from '../config/env.js';
import { enqueueWebhookJob } from '../services/webhookQueue.js';
import { ChatInLoveWebhookPayload } from '../types/webhook.js';

export const webhookRouter = Router();

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function isAuthorized(req: Request): boolean {
  if (!env.CHATINLOVE_WEBHOOK_SECRET) {
    // Never allow unauthenticated webhooks in production
    return env.NODE_ENV !== 'production';
  }
  const provided =
    req.get('X-Bot-Webhook-Secret') || req.get('X-Webhook-Secret') || '';
  return Boolean(provided) && safeEqual(provided, env.CHATINLOVE_WEBHOOK_SECRET);
}

webhookRouter.post('/inlove', async (req: Request, res: Response) => {
  if (!isAuthorized(req)) {
    res.status(401).json({ ok: false, error: 'Unauthorized webhook' });
    return;
  }

  const body = req.body as Partial<ChatInLoveWebhookPayload> | undefined;
  if (!body?.updateId || !body.message?.messageId || !body.message?.sender?.id) {
    res.status(400).json({ ok: false, error: 'Invalid webhook payload' });
    return;
  }

  try {
    // Persist job in PostgreSQL BEFORE acknowledging HTTP 200 (<5s SLA)
    await enqueueWebhookJob(body as ChatInLoveWebhookPayload);
    res.status(200).json({ ok: true, updateId: body.updateId });
  } catch (err) {
    console.error('[Webhook] Failed to enqueue webhook job:', err);
    res.status(503).json({ ok: false, error: 'Temporary queue failure' });
  }
});
