import express from 'express';
import { env } from './config/env.js';
import { ensureAiSchema } from './db/database.js';
import { webhookRouter } from './routes/webhookRoutes.js';
import { getBotMe } from './services/botGatewayClient.js';
import { startWebhookWorker } from './services/webhookQueue.js';

const app = express();

app.use(express.json({ limit: '256kb' }));

app.get('/', (_req, res) => {
  res.json({
    ok: true,
    service: 'inlove-ai-team',
    bot: `@${env.CHATINLOVE_BOT_USERNAME}`,
  });
});

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'inlove-ai-team',
    bot: `@${env.CHATINLOVE_BOT_USERNAME}`,
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/v1/webhooks', webhookRouter);

async function bootstrap(): Promise<void> {
  if (env.NODE_ENV === 'production' && !env.CHATINLOVE_WEBHOOK_SECRET) {
    throw new Error('CHATINLOVE_WEBHOOK_SECRET is required when NODE_ENV=production');
  }

  await ensureAiSchema();
  startWebhookWorker();

  app.listen(env.PORT, () => {
    console.log(`[inlove-ai-team] Listening on port ${env.PORT}`);
    console.log(
      `[VoiceService] TTS microservice: ${env.TTS_SERVICE_URL ? env.TTS_SERVICE_URL : '(not configured — using Gemini TTS fallback)'}`,
    );
    if (env.CHATINLOVE_BOT_TOKEN) {
      getBotMe()
        .then((me) => {
          console.log(`[BotGateway] Connected as @${me.username} (botUserId=${me.botUserId})`);
        })
        .catch((err: Error) => {
          console.warn(`[BotGateway] getMe check failed: ${err.message}`);
        });
    } else {
      console.warn('[BotGateway] CHATINLOVE_BOT_TOKEN not set yet');
    }
  });
}

bootstrap().catch((err) => {
  console.error('[inlove-ai-team] Startup failed:', err);
  process.exit(1);
});
