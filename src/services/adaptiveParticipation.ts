import { ChatInLoveWebhookPayload, ContextMessage, ConversationSettings } from '../types/webhook.js';
import { analyzeConversationContext, ConversationContextAnalysis } from './conversationIntelligence.js';

export interface Stage1Result {
  action: 'MUST_RESPOND' | 'EVALUATE_AI' | 'STAY_SILENT';
  reason: string;
  analysis?: ConversationContextAnalysis;
}

const HELP_OR_QUESTION_PATTERN =
  /(\?|help|how|what|why|when|where|can you|could you|please|explain|summarize|ideas|ជួយ|សួរ|យ៉ាងម៉េច|យ៉ាងណា|ហេតុអ្វី|តើ|អ្វី|បង្កើត|សង្ខេប)/i;

const TRIVIAL_CHATTER_PATTERN =
  /^(ok|okay|k|kk|haha|hehe|lol|yes|no|yep|nope|nice|cool|good|thanks|thank you|ty|បាទ|ចាស|អូខេ|ហាហា|អរគុណ|ល្អ|👍|❤️|😂|🙏)+[!.\s]*$/i;

/**
 * Stage 1 Deterministic Filter (0ms, $0 LLM cost):
 * Uses conversation context & intent analysis to prevent unnecessary interruptions,
 * enforce group cooldowns, and catch explicit mentions, replies, and natural needs.
 */
export function evaluateStage1Participation(params: {
  payload: ChatInLoveWebhookPayload;
  settings: ConversationSettings;
  botUserId: string;
  botUsername: string;
  cooldownSeconds: number;
  history?: ContextMessage[];
  now?: Date;
}): Stage1Result {
  const { payload, settings, botUserId, botUsername, cooldownSeconds, history = [], now = new Date() } = params;
  const msg = payload.message;
  const text = (msg.text || '').trim();
  const isGroup = (msg.conversationType || settings.conversationType) === 'GROUP';

  if (msg.sender.isBot || (botUserId && msg.sender.id === botUserId)) {
    return { action: 'STAY_SILENT', reason: 'Ignore bot-originated message' };
  }

  if (!settings.enabled) {
    return { action: 'STAY_SILENT', reason: 'AI is disabled in this conversation' };
  }

  const analysis = analyzeConversationContext({
    payload,
    history,
    settings,
    botUserId,
    botUsername,
    now,
  });

  if (!isGroup) {
    return { action: 'MUST_RESPOND', reason: 'Private conversation directly with AI', analysis };
  }

  // Direct reply to a message sent by this AI bot
  if (analysis.isReplyToBot) {
    return { action: 'MUST_RESPOND', reason: 'Direct reply to AI message', analysis };
  }

  // Explicit @mention or name call
  if (analysis.isDirectMention) {
    return { action: 'MUST_RESPOND', reason: 'Explicitly mentioned AI', analysis };
  }

  // Slash command or inline callback directed at AI
  if (text.startsWith('/') || Boolean(msg.callbackData)) {
    return { action: 'MUST_RESPOND', reason: 'Explicit command or callback', analysis };
  }

  if (!settings.adaptiveMode) {
    return { action: 'STAY_SILENT', reason: 'Group is in mentions-only mode', analysis };
  }

  // Prevent interrupting human-to-human replies unless AI was explicitly mentioned
  if (analysis.isReplyToOtherHuman) {
    return { action: 'STAY_SILENT', reason: 'Human-to-human reply — preventing unnecessary interruption', analysis };
  }

  const hasAttachment = Boolean(msg.fileUrl);
  if ((!text && !hasAttachment) || (text && TRIVIAL_CHATTER_PATTERN.test(text))) {
    return { action: 'STAY_SILENT', reason: 'Trivial casual chatter', analysis };
  }

  // Cooldown guard for unmentioned group messages
  if (settings.lastBotReplyAt && cooldownSeconds > 0) {
    const elapsedSec = (now.getTime() - settings.lastBotReplyAt.getTime()) / 1000;
    if (elapsedSec < cooldownSeconds) {
      return {
        action: 'STAY_SILENT',
        reason: `Group cooldown active (${Math.ceil(cooldownSeconds - elapsedSec)}s left)`,
        analysis,
      };
    }
  }

  if (
    hasAttachment ||
    analysis.isRecentBotFollowUp ||
    analysis.groupNeed === 'OFFER_HELP' ||
    HELP_OR_QUESTION_PATTERN.test(text) ||
    text.length >= 12
  ) {
    return {
      action: 'EVALUATE_AI',
      reason: hasAttachment
        ? 'Voice/media attachment in adaptive group — evaluate if AI help is requested'
        : `Conversation intelligence detected ${analysis.detectedIntent}`,
      analysis,
    };
  }

  return { action: 'STAY_SILENT', reason: 'Short message without trigger', analysis };
}
