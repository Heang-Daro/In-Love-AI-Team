import crypto from 'node:crypto';
import { Router, Request, Response } from 'express';
import { env } from '../config/env.js';
import { processIncomingWebhook } from '../services/aiOrchestrator.js';
import { ChatInLoveWebhookPayload } from '../types/webhook.js';

export const webhookRouter = Router();

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function isAuthorized(req: Request): boolean {
  if (!env.CHATINLOVE_WEBHOOK_SECRET) {
    return true;
  }
  const provided =
    req.get('X-Bot-Webhook-Secret') || req.get('X-Webhook-Secret') || '';
  return Boolean(provided) && safeEqual(provided, env.CHATINLOVE_WEBHOOK_SECRET);
}

webhookRouter.post('/inlove', (req: Request, res: Response) => {
  if (!isAuthorized(req)) {
    res.status(401).json({ ok: false, error: 'Unauthorized webhook' });
    return;
  }

  const body = req.body as Partial<ChatInLoveWebhookPayload> | undefined;
  if (!body?.updateId || !body.message?.messageId || !body.message?.sender?.id) {
    res.status(400).json({ ok: false, error: 'Invalid webhook payload' });
    return;
  }

  // Acknowledge immediately (<5s ChatInLove webhook SLA)
  res.status(200).json({ ok: true, updateId: body.updateId });

  setImmediate(() => {
    void processIncomingWebhook(body as ChatInLoveWebhookPayload);
  });
});
