import { env } from '../config/env.js';
import { AiDecisionType, ChatInLoveWebhookPayload, ContextMessage, ConversationSettings } from '../types/webhook.js';
import { evaluateStage1Participation } from './adaptiveParticipation.js';
import { sendBotMessage } from './botGatewayClient.js';
import {
  appendContextMessage,
  claimIncomingEvent,
  getOrCreateConversationSettings,
  getRecentContextMessages,
  logAiInteraction,
  markEventStatus,
  updateConversationSettings,
} from './contextStore.js';
import { detectLanguage, SupportedLang } from './languageDetector.js';
import { buildSystemPrompt } from './personalityEngine.js';

interface GeminiDecisionOutput {
  decision: AiDecisionType;
  intent: string;
  reason: string;
  response: string | null;
}

const stripFences = (raw: string): string =>
  raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

async function callGeminiOrchestrator(params: {
  lang: SupportedLang;
  isGroup: boolean;
  mustRespond: boolean;
  history: ContextMessage[];
  senderName: string;
  userText: string;
}): Promise<GeminiDecisionOutput> {
  if (!env.GEMINI_API_KEY) {
    if (!params.mustRespond) {
      return {
        decision: 'STAY_SILENT',
        intent: 'NO_API_KEY',
        reason: 'GEMINI_API_KEY not configured for Stage 2 evaluation',
        response: null,
      };
    }
    const reply =
      params.lang === 'km'
        ? `សួស្តី ${params.senderName}! ខ្ញុំគឺ In Love AI (@${env.CHATINLOVE_BOT_USERNAME})។ បច្ចុប្បន្ន GEMINI_API_KEY មិនទាន់បានកំណត់នៅលើ Server នៅឡើយទេ — សូមដាក់ key ដើម្បីឱ្យខ្ញុំជួយវិភាគ និងសហការជាមួយក្រុមអ្នកបានពេញលេញ!`
        : `Hi ${params.senderName}! I'm In Love AI (@${env.CHATINLOVE_BOT_USERNAME}). GEMINI_API_KEY isn't configured on the server yet—once added, I can collaborate, brainstorm, and help your team!`;
    return {
      decision: 'RESPOND',
      intent: 'FALLBACK_GREETING',
      reason: 'GEMINI_API_KEY not configured',
      response: reply,
    };
  }

  const systemPrompt = buildSystemPrompt(params.lang);
  const transcript = params.history
    .map((m) => `${m.isBot ? 'In Love AI' : m.senderName}: ${m.content}`)
    .join('\n');

  const userPrompt = `CONVERSATION TYPE: ${params.isGroup ? 'GROUP' : 'PRIVATE'}
STAGE 1 TRIGGER: ${params.mustRespond ? 'MUST_RESPOND (user addressed AI directly or private chat)' : 'EVALUATE_AI (unmentioned group message — stay silent unless you add clear value!)'}

RECENT CHAT CONTEXT:
${transcript || '(none)'}

LATEST MESSAGE from ${params.senderName}:
"${params.userText}"

Return STRICT JSON ONLY (no markdown fences):
{
  "decision": "${params.mustRespond ? 'RESPOND | USE_SKILL | ASK_CLARIFICATION' : 'RESPOND | STAY_SILENT'}",
  "intent": "short_snake_case_intent",
  "reason": "brief internal explanation",
  "response": "string or null (MUST be null when decision is STAY_SILENT)"
}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }],
          },
        ],
        generationConfig: {
          temperature: 0.55,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini API failed (${res.status}): ${errText.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(stripFences(rawText)) as Partial<GeminiDecisionOutput>;

    const decision: AiDecisionType = parsed.decision || (params.mustRespond ? 'RESPOND' : 'STAY_SILENT');
    if (decision === 'STAY_SILENT' && !params.mustRespond) {
      return {
        decision: 'STAY_SILENT',
        intent: parsed.intent || 'CASUAL_GROUP_CHAT',
        reason: parsed.reason || 'AI decided not to interrupt',
        response: null,
      };
    }

    return {
      decision: decision === 'STAY_SILENT' ? 'RESPOND' : decision,
      intent: parsed.intent || 'CONVERSATION',
      reason: parsed.reason || 'Generated response',
      response: parsed.response ? String(parsed.response).trim() : null,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function handleBuiltInCommand(
  text: string,
  settings: ConversationSettings,
  lang: SupportedLang,
  chatId: string,
): Promise<boolean> {
  const lower = text.trim().toLowerCase();
  if (lower === '/start' || lower === '/help') {
    const msg =
      lang === 'km'
        ? `សួស្តី! ខ្ញុំគឺ **In Love AI** (@${env.CHATINLOVE_BOT_USERNAME}) 🤖\n` +
          '• ក្នុងឆាតឯកជន អ្នកអាចសួរ ឬពិភាក្សាជាមួយខ្ញុំបានគ្រប់ពេល។\n' +
          '• ក្នុង Group ខ្ញុំនឹងស្តាប់បរិបទ និងចូលរួមជួយពេលមានសំណួរ ឬពេលអ្នក `@inlove_ai` ហៅខ្ញុំ (បើដកខ្ញុំចេញពី Group ខ្ញុំនឹងឈប់ចូលរួម)។\n' +
          '• Commands: `/ai mode adaptive` (ឆ្លាតវៃ) ឬ `/ai mode mentions` (ឆ្លើយតែពេលហៅ)'
        : `Hey there! I'm **In Love AI** (@${env.CHATINLOVE_BOT_USERNAME}) 🤖\n` +
          '• In private chat, talk to me anytime.\n' +
          '• In groups, I stay quiet during casual banter and jump in when mentioned (`@inlove_ai`), replied to, or when I can genuinely help.\n' +
          '• Commands: `/ai mode adaptive` or `/ai mode mentions`';
    await sendBotMessage({ chatId, text: msg });
    return true;
  }

  if (lower === '/ai mode mentions' || lower === '/ai mentions') {
    await updateConversationSettings(settings.conversationId, { adaptiveMode: false });
    await sendBotMessage({
      chatId,
      text: lang === 'km'
        ? '✅ បានប្តូរទៅ **Mentions Only** — ខ្ញុំនឹងឆ្លើយតបតែពេលអ្នក `@inlove_ai` ឬ Reply មកខ្ញុំប៉ុណ្ណោះ។'
        : '✅ Switched to **Mentions Only** — I will only reply when mentioned or replied to.',
    });
    return true;
  }

  if (lower === '/ai mode adaptive' || lower === '/ai adaptive') {
    await updateConversationSettings(settings.conversationId, { adaptiveMode: true });
    await sendBotMessage({
      chatId,
      text: lang === 'km'
        ? '✅ បានប្តូរទៅ **Adaptive Mode** — ខ្ញុំនឹងចូលរួមជួយក្រុមដោយឆ្លាតវៃនៅពេលចាំបាច់។'
        : '✅ Switched to **Adaptive Mode** — I will participate naturally when helpful.',
    });
    return true;
  }

  return false;
}

export async function processIncomingWebhook(payload: ChatInLoveWebhookPayload): Promise<void> {
  const msg = payload.message;
  const conversationId = msg.conversationId || msg.chatId;
  const chatId = msg.conversationId || msg.chatId || msg.sender.id;
  const senderId = msg.sender.id;
  const text = (msg.text || '').trim();

  // 1. Idempotency check
  const claimed = await claimIncomingEvent(payload.updateId, conversationId, senderId);
  if (!claimed) {
    return;
  }

  try {
    const convType: 'PRIVATE' | 'GROUP' =
      String(msg.conversationType || '').toUpperCase() === 'GROUP' ? 'GROUP' : 'PRIVATE';
    const settings = await getOrCreateConversationSettings(conversationId, convType);

    // Save incoming message to short-term context (skip pure bot messages)
    if (text && !msg.sender.isBot && senderId !== env.CHATINLOVE_BOT_USER_ID) {
      await appendContextMessage(conversationId, {
        messageId: msg.messageId,
        senderId,
        senderName: msg.sender.name || 'User',
        isBot: false,
        content: text,
        sentAt: msg.sentAt ? new Date(msg.sentAt) : new Date(),
      });
    }

    const lang = detectLanguage(text);

    // Built-in slash commands (/start, /help, /ai mode ...)
    if (text.startsWith('/') && (await handleBuiltInCommand(text, settings, lang, chatId))) {
      await updateConversationSettings(conversationId, { lastBotReplyAt: new Date() });
      await markEventStatus(payload.updateId, 'PROCESSED');
      return;
    }

    // 2. Stage 1 Deterministic Filter
    const stage1 = evaluateStage1Participation({
      payload,
      settings,
      botUserId: env.CHATINLOVE_BOT_USER_ID,
      botUsername: env.CHATINLOVE_BOT_USERNAME,
      cooldownSeconds: env.GROUP_COOLDOWN_SECONDS,
    });

    if (stage1.action === 'STAY_SILENT') {
      await logAiInteraction({
        conversationId,
        userId: senderId,
        inputMessageId: msg.messageId,
        decision: 'STAY_SILENT',
        intent: 'STAGE1_FILTER',
        reason: stage1.reason,
        responseText: null,
      });
      await markEventStatus(payload.updateId, 'SILENT');
      return;
    }

    // 3. Load recent conversation context & run Stage 2 AI Orchestrator
    const history = await getRecentContextMessages(conversationId, env.CONTEXT_WINDOW_MESSAGES);
    const aiOut = await callGeminiOrchestrator({
      lang,
      isGroup: convType === 'GROUP',
      mustRespond: stage1.action === 'MUST_RESPOND',
      history,
      senderName: msg.sender.name || 'Friend',
      userText: text,
    });

    if (aiOut.decision === 'STAY_SILENT' || !aiOut.response) {
      await logAiInteraction({
        conversationId,
        userId: senderId,
        inputMessageId: msg.messageId,
        decision: 'STAY_SILENT',
        intent: aiOut.intent,
        reason: aiOut.reason,
        responseText: null,
      });
      await markEventStatus(payload.updateId, 'SILENT');
      return;
    }

    // 4. Send reply via ChatInLove Bot Gateway & record bot turn in context
    await sendBotMessage({ chatId, text: aiOut.response });
    await appendContextMessage(conversationId, {
      messageId: `bot_${payload.updateId}`,
      senderId: env.CHATINLOVE_BOT_USER_ID || 'inlove_ai',
      senderName: 'In Love AI',
      isBot: true,
      content: aiOut.response,
      sentAt: new Date(),
    });
    await updateConversationSettings(conversationId, { lastBotReplyAt: new Date() });
    await logAiInteraction({
      conversationId,
      userId: senderId,
      inputMessageId: msg.messageId,
      decision: aiOut.decision,
      intent: aiOut.intent,
      reason: aiOut.reason,
      responseText: aiOut.response,
    });
    await markEventStatus(payload.updateId, 'PROCESSED');
  } catch (err) {
    console.error(`[Orchestrator] Failed event=${payload.updateId}:`, err);
    await markEventStatus(payload.updateId, 'FAILED').catch(() => {});
  }
}
