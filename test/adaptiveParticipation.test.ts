import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateStage1Participation } from '../src/services/adaptiveParticipation.js';
import { detectLanguage } from '../src/services/languageDetector.js';
import { ChatInLoveWebhookPayload, ConversationSettings } from '../src/types/webhook.js';

const baseSettings: ConversationSettings = {
  conversationId: 'conv_1',
  conversationType: 'GROUP',
  enabled: true,
  adaptiveMode: true,
  lastBotReplyAt: null,
};

const makePayload = (overrides: Partial<ChatInLoveWebhookPayload['message']> = {}): ChatInLoveWebhookPayload => ({
  updateId: 'upd_1',
  message: {
    messageId: 'msg_1',
    chatId: 'conv_1',
    conversationId: 'conv_1',
    conversationType: 'GROUP',
    sender: { id: 'user_1', name: 'Daro', isBot: false },
    text: 'hello',
    ...overrides,
  },
});

test('responds immediately in PRIVATE chat', () => {
  const res = evaluateStage1Participation({
    payload: makePayload({ conversationType: 'PRIVATE', text: 'សួស្តី' }),
    settings: { ...baseSettings, conversationType: 'PRIVATE' },
    botUserId: 'bot_user_1',
    botUsername: 'inlove_ai',
    cooldownSeconds: 35,
  });
  assert.equal(res.action, 'MUST_RESPOND');
});

test('responds when explicitly mentioned in GROUP chat', () => {
  const res = evaluateStage1Participation({
    payload: makePayload({ text: 'Hey @inlove_ai what do you think?' }),
    settings: baseSettings,
    botUserId: 'bot_user_1',
    botUsername: 'inlove_ai',
    cooldownSeconds: 35,
  });
  assert.equal(res.action, 'MUST_RESPOND');
});

test('responds when user replies directly to AI message', () => {
  const res = evaluateStage1Participation({
    payload: makePayload({ text: 'Yes please!', replyToSenderId: 'bot_user_1' }),
    settings: baseSettings,
    botUserId: 'bot_user_1',
    botUsername: 'inlove_ai',
    cooldownSeconds: 35,
  });
  assert.equal(res.action, 'MUST_RESPOND');
});

test('stays silent on trivial group chatter', () => {
  const res = evaluateStage1Participation({
    payload: makePayload({ text: 'haha ok' }),
    settings: baseSettings,
    botUserId: 'bot_user_1',
    botUsername: 'inlove_ai',
    cooldownSeconds: 35,
  });
  assert.equal(res.action, 'STAY_SILENT');
});

test('enforces group cooldown for unmentioned questions', () => {
  const res = evaluateStage1Participation({
    payload: makePayload({ text: 'How do we fix this database bug?' }),
    settings: { ...baseSettings, lastBotReplyAt: new Date(Date.now() - 5_000) },
    botUserId: 'bot_user_1',
    botUsername: 'inlove_ai',
    cooldownSeconds: 35,
  });
  assert.equal(res.action, 'STAY_SILENT');
});

test('sends unmentioned group question to Stage 2 AI evaluation after cooldown', () => {
  const res = evaluateStage1Participation({
    payload: makePayload({ text: 'តើយើងគួររៀបចំ backend នេះយ៉ាងម៉េច?' }),
    settings: { ...baseSettings, lastBotReplyAt: new Date(Date.now() - 60_000) },
    botUserId: 'bot_user_1',
    botUsername: 'inlove_ai',
    cooldownSeconds: 35,
  });
  assert.equal(res.action, 'EVALUATE_AI');
});

test('detects Khmer vs English cleanly', () => {
  assert.equal(detectLanguage('សួស្តី In Love AI'), 'km');
  assert.equal(detectLanguage('Can you help us organize tasks?'), 'en');
});
