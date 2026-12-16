const RESUME_HANDOFF_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const RESUME_DM_COOLDOWN_MS = 12 * 60 * 60 * 1000; // 12 hours
const DUPLICATE_SPAM_WINDOW_MS = 2 * 60 * 1000; // 2 minutes

export type ResumeHandoffStage = 'FIRST_HANDOFF' | 'REMINDER_NO_MENTION' | 'SILENT';

interface HandoffEntry {
  count: number;
  windowStartMs: number;
}

interface DuplicateEntry {
  normalizedText: string;
  count: number;
  lastSeenMs: number;
}

const resumeHandoffByConvUser = new Map<string, HandoffEntry>();
const resumeDmSentByUser = new Map<string, number>();
const recentMessageByConvUser = new Map<string, DuplicateEntry>();

/**
 * Escalates repeated CV/Resume requests from the same user in a conversation:
 * - 1st time in 15m -> full handoff with @resume_builder_bot mention (+ DM if 12h cooldown clear)
 * - 2nd time in 15m -> short reminder WITHOUT mentioning @resume_builder_bot and WITHOUT DM
 * - 3rd+ time in 15m -> SILENT (ignore trolling/spam)
 */
export function evaluateResumeHandoffAttempt(params: {
  conversationId: string;
  userId: string;
  nowMs?: number;
}): { stage: ResumeHandoffStage; shouldTriggerDm: boolean } {
  const now = params.nowMs ?? Date.now();
  const key = `${params.conversationId}:${params.userId}`;
  const existing = resumeHandoffByConvUser.get(key);

  let count = 1;
  if (existing && now - existing.windowStartMs <= RESUME_HANDOFF_WINDOW_MS) {
    count = existing.count + 1;
    existing.count = count;
  } else {
    resumeHandoffByConvUser.set(key, { count: 1, windowStartMs: now });
  }

  if (count >= 3) {
    return { stage: 'SILENT', shouldTriggerDm: false };
  }
  if (count === 2) {
    return { stage: 'REMINDER_NO_MENTION', shouldTriggerDm: false };
  }

  const lastDmMs = resumeDmSentByUser.get(params.userId) ?? 0;
  const shouldTriggerDm = now - lastDmMs > RESUME_DM_COOLDOWN_MS;
  if (shouldTriggerDm) {
    resumeDmSentByUser.set(params.userId, now);
  }
  return { stage: 'FIRST_HANDOFF', shouldTriggerDm };
}

/**
 * Returns true if the same user sends the exact same non-command text repeatedly
 * within 2 minutes (e.g. trolling/spamming the bot with identical messages).
 */
export function isDuplicateSpamMessage(params: {
  conversationId: string;
  userId: string;
  text: string;
  nowMs?: number;
}): boolean {
  const normalized = (params.text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized || normalized.startsWith('/')) {
    return false;
  }
  const now = params.nowMs ?? Date.now();
  const key = `${params.conversationId}:${params.userId}`;
  const prev = recentMessageByConvUser.get(key);

  if (prev && prev.normalizedText === normalized && now - prev.lastSeenMs <= DUPLICATE_SPAM_WINDOW_MS) {
    prev.count += 1;
    prev.lastSeenMs = now;
    return prev.count >= 2;
  }

  recentMessageByConvUser.set(key, {
    normalizedText: normalized,
    count: 1,
    lastSeenMs: now,
  });
  return false;
}

export function resetAntiSpamStateForTests(): void {
  resumeHandoffByConvUser.clear();
  resumeDmSentByUser.clear();
  recentMessageByConvUser.clear();
}
