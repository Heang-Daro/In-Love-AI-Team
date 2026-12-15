import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  NODE_ENV: z.string().default('development'),
  DATABASE_URL: z.string().optional().default(''),
  CHATINLOVE_API_BASE_URL: z.string().default('https://api.in-love.workers.dev'),
  CHATINLOVE_BOT_TOKEN: z.string().optional().default(''),
  CHATINLOVE_BOT_USER_ID: z.string().optional().default(''),
  CHATINLOVE_BOT_USERNAME: z.string().default('in_love_assistance_bot'),
  CHATINLOVE_WEBHOOK_SECRET: z.string().optional().default(''),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GEMINI_TTS_VOICE_FEMALE: z.string().default('Kore'),
  GEMINI_TTS_VOICE_MALE: z.string().default('Puck'),
  GEMINI_TTS_DEFAULT_GENDER: z.enum(['female', 'male']).default('female'),
  TTS_SERVICE_URL: z.string().optional().default(process.env.TTS_URL || ''),
  TTS_SERVICE_API_KEY: z.string().optional().default(''),
  GROUP_COOLDOWN_SECONDS: z.coerce.number().int().min(0).max(600).default(35),
  CONTEXT_WINDOW_MESSAGES: z.coerce.number().int().min(4).max(50).default(18),
  GROUP_ADMIN_USER_IDS: z.string().optional().default(''),
  APP_NAME: z.string().default('In Love (ChatInLove)'),
  CREATOR_NAME: z.string().default('Heang Daro'),
  CREATOR_ROLE: z.string().default('Founder & Lead Developer of In Love'),
  CREATOR_INLOVE: z.string().default('Heang Daro (@heangdaro)'),
  CREATOR_TELEGRAM: z.string().default('https://t.me/heangdaro (@heangdaro)'),
  CREATOR_FACEBOOK: z.string().default('https://www.facebook.com/share/1DWhy7m6sN/'),
  CREATOR_GITHUB: z.string().default('https://github.com/Heang-Daro'),
  CREATOR_BIO: z.string().optional().default(''),
  RESUME_BOT_USERNAME: z.string().default('resume_builder_bot'),
});

export const env = envSchema.parse(process.env);
