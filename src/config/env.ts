import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  NODE_ENV: z.string().default('development'),
  DATABASE_URL: z.string().optional().default(''),
  CHATINLOVE_API_BASE_URL: z.string().default('https://api.bot-3cc.workers.dev'),
  CHATINLOVE_BOT_TOKEN: z.string().optional().default(''),
  CHATINLOVE_BOT_USER_ID: z.string().optional().default(''),
  CHATINLOVE_BOT_USERNAME: z.string().default('inlove_ai'),
  CHATINLOVE_WEBHOOK_SECRET: z.string().optional().default(''),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GROUP_COOLDOWN_SECONDS: z.coerce.number().int().min(0).max(600).default(35),
  CONTEXT_WINDOW_MESSAGES: z.coerce.number().int().min(4).max(50).default(18),
});

export const env = envSchema.parse(process.env);
