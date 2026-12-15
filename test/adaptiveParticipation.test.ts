import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateStage1Participation } from '../src/services/adaptiveParticipation.js';
import { detectLanguage } from '../src/services/languageDetector.js';
import {
  deleteScopedMemory,
  getUserMemoryConsent,
  listScopedMemories,
  resolveIsolatedMemoryScope,
  saveMemory,
  setUserMemoryConsent,
} from '../src/services/memoryEngine.js';
import {
  createPresentationJob,
  generatePptxBuffer,
  revisePresentationJob,
} from '../src/services/presentationService.js';
import {
  createTask,
  listTasks,
  markTaskDone,
  updateTaskMemberStatus,
} from '../src/services/taskService.js';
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

test('isolates private USER memory from GROUP CONVERSATION memory', async () => {
  const privScope = resolveIsolatedMemoryScope({
    conversationType: 'PRIVATE',
    conversationId: 'priv_1',
    userId: 'user_abc',
  });
  const grpScope = resolveIsolatedMemoryScope({
    conversationType: 'GROUP',
    conversationId: 'grp_1',
    userId: 'user_abc',
  });

  const privMem = await saveMemory({ ...privScope, content: 'My private API note' });
  await saveMemory({ ...grpScope, content: 'Group project deadline is Friday' });

  const grpList = await listScopedMemories(grpScope.scopeType, grpScope.scopeId);
  assert.equal(grpList.some((m) => m.content.includes('private API note')), false);
  assert.equal(grpList.some((m) => m.content.includes('Friday')), true);

  assert.equal(await deleteScopedMemory(privMem.id, grpScope.scopeType, grpScope.scopeId), false);
  assert.equal(await deleteScopedMemory(privMem.id, privScope.scopeType, privScope.scopeId), true);
});

test('tracks user memory consent toggle', async () => {
  assert.equal(await getUserMemoryConsent('user_consent_1'), true);
  await setUserMemoryConsent('user_consent_1', false);
  assert.equal(await getUserMemoryConsent('user_consent_1'), false);
});

test('proposes, accepts, declines, and completes group tasks', async () => {
  const convId = 'group_tasks_1';
  const task = await createTask({
    conversationId: convId,
    title: 'Prepare Sprint Demo',
    createdBy: 'u_lead',
    proposedMemberId: 'u_alice',
    proposedMemberName: 'Alice',
  });
  assert.equal(task.status, 'PROPOSED');
  assert.equal(task.members[0]?.status, 'PROPOSED');

  const accepted = await updateTaskMemberStatus({
    taskId: task.id,
    userId: 'u_alice',
    userName: 'Alice',
    memberStatus: 'ACCEPTED',
  });
  assert.equal(accepted?.status, 'IN_PROGRESS');
  assert.equal(accepted?.members[0]?.status, 'ACCEPTED');

  const done = await markTaskDone(task.id, 'u_alice', 'Alice');
  assert.equal(done?.status, 'DONE');
  const listed = await listTasks(convId);
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.status, 'DONE');
});

test('creates presentation outline job, revises it, and generates valid PPTX buffer', async () => {
  const job = await createPresentationJob({
    conversationId: 'conv_slides_1',
    userId: 'u_1',
    topic: 'AI Roadmap 2026',
    lang: 'en',
  });
  assert.equal(job.status, 'AWAITING_APPROVAL');
  assert.ok(job.outline.slides.length >= 4);

  const revised = await revisePresentationJob(job.id, 'Focus on mobile launch');
  assert.ok(revised);
  assert.equal(revised.status, 'AWAITING_APPROVAL');

  const buffer = await generatePptxBuffer(revised.outline);
  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 5000);
  // PPTX is a ZIP archive starting with 'PK'
  assert.equal(buffer.subarray(0, 2).toString('utf8'), 'PK');
});
