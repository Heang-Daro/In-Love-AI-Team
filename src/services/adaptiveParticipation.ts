import { ChatInLoveWebhookPayload, ConversationSettings } from '../types/webhook.js';

export interface Stage1Result {
  action: 'MUST_RESPOND' | 'EVALUATE_AI' | 'STAY_SILENT';
  reason: string;
}

const HELP_OR_QUESTION_PATTERN =
  /(\?|help|how|what|why|when|where|can you|could you|please|explain|summarize|ideas|ជួយ|សួរ|យ៉ាងម៉េច|យ៉ាងណា|ហេតុអ្វី|តើ|អ្វី|បង្កើត|សង្ខេប)/i;

const TRIVIAL_CHATTER_PATTERN =
  /^(ok|okay|k|kk|haha|hehe|lol|yes|no|yep|nope|nice|cool|good|thanks|thank you|ty|បាទ|ចាស|អូខេ|ហាហា|អរគុណ|ល្អ|👍|❤️|😂|🙏)+[!.\s]*$/i;

/**
 * Stage 1 Deterministic Filter (0ms, $0 LLM cost):
 * Filters out trivial group chatter, enforces cooldowns, and catches explicit mentions/replies.
 */
export function evaluateStage1Participation(params: {
  payload: ChatInLoveWebhookPayload;
  settings: ConversationSettings;
  botUserId: string;
  botUsername: string;
  cooldownSeconds: number;
  now?: Date;
}): Stage1Result {
  const { payload, settings, botUserId, botUsername, cooldownSeconds, now = new Date() } = params;
  const msg = payload.message;
  const text = (msg.text || '').trim();
  const isGroup = (msg.conversationType || settings.conversationType) === 'GROUP';

  if (msg.sender.isBot || (botUserId && msg.sender.id === botUserId)) {
    return { action: 'STAY_SILENT', reason: 'Ignore bot-originated message' };
  }

  if (!settings.enabled) {
    return { action: 'STAY_SILENT', reason: 'AI is disabled in this conversation' };
  }

  if (!isGroup) {
    return { action: 'MUST_RESPOND', reason: 'Private conversation directly with AI' };
  }

  // Direct reply to a message sent by this AI bot
  if (botUserId && msg.replyToSenderId && msg.replyToSenderId === botUserId) {
    return { action: 'MUST_RESPOND', reason: 'Direct reply to AI message' };
  }

  // Explicit @mention or name call (avoiding false positives on empty text)
  const cleanUsername = botUsername.replace(/^@/, '').toLowerCase();
  const lowerText = text.toLowerCase();
  if (
    (cleanUsername && (lowerText.includes(`@${cleanUsername}`) || lowerText.startsWith(cleanUsername))) ||
    /\b(in\s*love\s*ai|inlove\s*ai)\b/i.test(text)
  ) {
    return { action: 'MUST_RESPOND', reason: 'Explicitly mentioned AI' };
  }

  // Slash command directed at AI
  if (text.startsWith('/') || Boolean(msg.callbackData)) {
    return { action: 'MUST_RESPOND', reason: 'Explicit command or callback' };
  }

  if (!settings.adaptiveMode) {
    return { action: 'STAY_SILENT', reason: 'Group is in mentions-only mode' };
  }

  if (!text || TRIVIAL_CHATTER_PATTERN.test(text)) {
    return { action: 'STAY_SILENT', reason: 'Trivial casual chatter' };
  }

  // Cooldown guard for unmentioned group messages
  if (settings.lastBotReplyAt && cooldownSeconds > 0) {
    const elapsedSec = (now.getTime() - settings.lastBotReplyAt.getTime()) / 1000;
    if (elapsedSec < cooldownSeconds) {
      return { action: 'STAY_SILENT', reason: `Group cooldown active (${Math.ceil(cooldownSeconds - elapsedSec)}s left)` };
    }
  }

  if (HELP_OR_QUESTION_PATTERN.test(text) || text.length >= 25) {
    return { action: 'EVALUATE_AI', reason: 'Potential question, problem, or meaningful group discussion' };
  }

  return { action: 'STAY_SILENT', reason: 'Short message without trigger' };
}
