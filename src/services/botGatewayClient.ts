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

export async function markBotRead(params: { chatId: string }): Promise<void> {
  try {
    await requestGateway('/api/bot-api/markRead', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId: params.chatId }),
    });
  } catch {
    // Non-fatal: older gateway deployments may not expose markRead
  }
}

export async function sendBotChatAction(params: {
  chatId: string;
  action?: 'TYPING' | 'RECORD_VOICE' | 'STOP_TYPING';
  isTyping?: boolean;
}): Promise<void> {
  try {
    await requestGateway('/api/bot-api/sendChatAction', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chatId: params.chatId,
        action: params.action || 'TYPING',
        ...(params.isTyping !== undefined ? { isTyping: params.isTyping } : {}),
      }),
    });
  } catch {
    // Non-fatal: older gateway deployments may not expose sendChatAction
  }
}

export async function sendBotMedia(params: {
  chatId: string;
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  caption?: string;
  messageType?: 'IMAGE' | 'FILE' | 'VOICE';
  buttons?: InlineButton[][];
}): Promise<unknown> {
  const form = new FormData();
  form.append('chatId', params.chatId);
  form.append('file', new Blob([new Uint8Array(params.buffer)], { type: params.mimeType }), params.fileName);
  if (params.caption) form.append('caption', params.caption);
  if (params.messageType) form.append('messageType', params.messageType);
  if (params.buttons?.length) {
    form.append('buttons', JSON.stringify(params.buttons));
  }

  return requestGateway('/api/bot-api/sendMedia', {
    method: 'POST',
    body: form,
  });
}

export async function handoffToOfficialBot(params: {
  targetBotUsername: string;
  targetUserId: string;
  sourceConversationId?: string;
  userMessage?: string;
  greetingText?: string;
}): Promise<void> {
  try {
    await requestGateway('/api/bot-api/handoff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetBotUsername: params.targetBotUsername.replace(/^@/, ''),
        targetUserId: params.targetUserId,
        ...(params.sourceConversationId ? { sourceConversationId: params.sourceConversationId } : {}),
        ...(params.userMessage ? { userMessage: params.userMessage.slice(0, 4000) } : {}),
        ...(params.greetingText ? { greetingText: params.greetingText.slice(0, 2000) } : {}),
      }),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[BotGateway] Official bot handoff skipped/failed: ${msg}`);
  }
}
