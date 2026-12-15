import { env } from '../config/env.js';

export interface InlineButton {
  text: string;
  callbackData: string;
}

async function requestGateway<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!env.CHATINLOVE_BOT_TOKEN) {
    throw new Error('CHATINLOVE_BOT_TOKEN is not configured');
  }
  const baseUrl = env.CHATINLOVE_API_BASE_URL.replace(/\/$/, '');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...init.headers,
        'X-Bot-Token': env.CHATINLOVE_BOT_TOKEN,
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Bot Gateway error (${res.status}): ${body.slice(0, 300)}`);
    }
    const ct = res.headers.get('content-type') || '';
    return (ct.includes('application/json') ? res.json() : res.text()) as Promise<T>;
  } finally {
    clearTimeout(timeout);
  }
}

export async function getBotMe(): Promise<{ id: string; botUserId: string; username: string }> {
  return requestGateway('/api/bot-api/getMe');
}

export async function sendBotMessage(params: {
  chatId: string;
  text: string;
  buttons?: InlineButton[][];
}): Promise<unknown> {
  return requestGateway('/api/bot-api/sendMessage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chatId: params.chatId,
      text: params.text,
      ...(params.buttons?.length ? { buttons: params.buttons } : {}),
    }),
  });
}
