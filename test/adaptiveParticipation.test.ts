import assert from 'node:assert/strict';
import test from 'node:test';
import { env } from '../src/config/env.js';
import { evaluateStage1Participation } from '../src/services/adaptiveParticipation.js';
import {
  evaluateResumeHandoffAttempt,
  isDuplicateSpamMessage,
  resetAntiSpamStateForTests,
} from '../src/services/antiSpamGuard.js';
import { isGroupSettingsAdmin, processIncomingWebhook } from '../src/services/aiOrchestrator.js';
import {
  analyzeConversationContext,
  detectNaturalSkillHint,
  isResumeOrCvRequest,
} from '../src/services/conversationIntelligence.js';
import { containsThaiScript, detectLanguage, sanitizeThaiScript } from '../src/services/languageDetector.js';
import {
  deleteScopedMemory,
  getUserMemoryConsent,
  listScopedMemories,
  resolveIsolatedMemoryScope,
  saveMemory,
  setUserMemoryConsent,
} from '../src/services/memoryEngine.js';
import {
  analyzeAttachment,
  extractOfficeXmlText,
  isSafeAttachmentUrl,
  isSupportedAttachmentMime,
} from '../src/services/attachmentService.js';
import { buildSystemPrompt, getDefaultPersonality } from '../src/services/personalityEngine.js';
import { generateDocumentFile } from '../src/services/documentService.js';
import { generateSongOrStory } from '../src/services/entertainmentService.js';
import {
  createPresentationJob,
  generatePptxBuffer,
  revisePresentationJob,
} from '../src/services/presentationService.js';
import { runTechnicalResearch } from '../src/services/researchService.js';
import {
  isIncomingVoiceMessage,
  resolveEdgeTtsVoice,
  resolveTtsVoice,
  setVoiceGender,
  shouldReplyWithVoice,
  synthesizeSpeechAudio,
} from '../src/services/voiceService.js';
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
  assert.equal(detectLanguage(''), 'km');
  assert.equal(containsThaiScript('សួស្តី'), false);
  assert.equal(containsThaiScript('สวัสดี'), true);
  assert.equal(sanitizeThaiScript('សួស្តី สวัสดี Daro'), 'សួស្តី Daro');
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

test('validates attachment URLs and supported MIME types safely', () => {
  assert.equal(isSafeAttachmentUrl('https://cdn.example.com/report.pdf'), true);
  assert.equal(isSafeAttachmentUrl('/api/media/files/voice-123'), true);
  assert.equal(isSafeAttachmentUrl('http://127.0.0.1:8080/secret'), false);
  assert.equal(isSafeAttachmentUrl('http://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafeAttachmentUrl('file:///etc/passwd'), false);

  assert.equal(isSupportedAttachmentMime('application/pdf', 'doc.pdf').valid, true);
  assert.equal(isSupportedAttachmentMime('image/png', 'photo.png').valid, true);
  assert.equal(isSupportedAttachmentMime('application/octet-stream', 'notes.md').valid, true);
  assert.equal(isSupportedAttachmentMime('application/x-msdownload', 'app.exe').valid, false);
});

test('generates structured technical research report in Khmer and English', async () => {
  const prevKey = env.GEMINI_API_KEY;
  env.GEMINI_API_KEY = '';
  try {
    const enReport = await runTechnicalResearch('PostgreSQL vs MongoDB', 'en');
    assert.equal(enReport.lang, 'en');
    assert.ok(enReport.markdown.includes('PostgreSQL vs MongoDB'));

    const kmReport = await runTechnicalResearch('Cloudflare Workers', 'km');
    assert.equal(kmReport.lang, 'km');
    assert.ok(kmReport.markdown.includes('Cloudflare Workers'));
  } finally {
    env.GEMINI_API_KEY = prevKey;
  }
});

test('antiSpamGuard escalates repeated CV handoffs and suppresses duplicate spam', () => {
  resetAntiSpamStateForTests();
  const baseNow = 1_700_000_000_000;

  const first = evaluateResumeHandoffAttempt({ conversationId: 'c_spam', userId: 'u_spam', nowMs: baseNow });
  assert.deepEqual(first, { stage: 'FIRST_HANDOFF', shouldTriggerDm: true });

  const second = evaluateResumeHandoffAttempt({ conversationId: 'c_spam', userId: 'u_spam', nowMs: baseNow + 10_000 });
  assert.deepEqual(second, { stage: 'REMINDER_NO_MENTION', shouldTriggerDm: false });

  const third = evaluateResumeHandoffAttempt({ conversationId: 'c_spam', userId: 'u_spam', nowMs: baseNow + 20_000 });
  assert.deepEqual(third, { stage: 'SILENT', shouldTriggerDm: false });

  const later = evaluateResumeHandoffAttempt({
    conversationId: 'c_spam_2',
    userId: 'u_spam',
    nowMs: baseNow + 20 * 60 * 1000,
  });
  assert.deepEqual(later, { stage: 'FIRST_HANDOFF', shouldTriggerDm: false });

  assert.equal(
    isDuplicateSpamMessage({ conversationId: 'c_dup', userId: 'u_dup', text: 'សួស្តី', nowMs: baseNow }),
    false,
  );
  assert.equal(
    isDuplicateSpamMessage({ conversationId: 'c_dup', userId: 'u_dup', text: 'សួស្តី', nowMs: baseNow + 5000 }),
    true,
  );
});

test('supports reading .docx, .pptx, and .xlsx attachments and extracts text from generated docx', async () => {
  assert.equal(isSupportedAttachmentMime(null, 'plan.docx', 'FILE').valid, true);
  assert.equal(isSupportedAttachmentMime(null, 'slides.pptx', 'FILE').valid, true);
  assert.equal(isSupportedAttachmentMime(null, 'budget.xlsx', 'FILE').valid, true);
  assert.equal(isSupportedAttachmentMime('application/octet-stream', null, 'FILE').valid, true);

  const prevKey = env.GEMINI_API_KEY;
  env.GEMINI_API_KEY = '';
  try {
    const doc = await generateDocumentFile({
      topic: 'School Website Architecture',
      lang: 'en',
    });
    const extracted = await extractOfficeXmlText(doc.buffer, doc.mimeType);
    assert.ok(extracted.includes('School Website Architecture'));
  } finally {
    env.GEMINI_API_KEY = prevKey;
  }
});

test('detectNaturalSkillHint detects SING and TELL_STORY and generateSongOrStory works', async () => {
  assert.equal(detectNaturalSkillHint('ជួយច្រៀងបទស្នេហាបន្តិច').hint, 'SING');
  assert.equal(detectNaturalSkillHint('Sing a song about friendship').hint, 'SING');
  assert.equal(detectNaturalSkillHint('ជួយនិទានរឿងកូនចាបឱ្យស្ដាប់').hint, 'TELL_STORY');
  assert.equal(detectNaturalSkillHint('Tell me a bedtime story').hint, 'TELL_STORY');

  const prevKey = env.GEMINI_API_KEY;
  env.GEMINI_API_KEY = '';
  try {
    const song = await generateSongOrStory({ mode: 'SING', lang: 'km' });
    const story = await generateSongOrStory({ mode: 'STORY', lang: 'km' });
    assert.ok(song.length > 20);
    assert.ok(story.length > 40);
    assert.equal(isResumeOrCvRequest('សុំយោបល់កែ CV តិច'), true);
    assert.equal(isResumeOrCvRequest('ជួយមើល ស៊ីវី ខ្ញុំ'), true);
    assert.equal(isResumeOrCvRequest('How to format my resume?'), true);
    assert.equal(isResumeOrCvRequest('ជួយធ្វើផែនការវេបសាយសាលា'), false);
  } finally {
    env.GEMINI_API_KEY = prevKey;
  }
});

test('antiSpamGuard escalates repeated CV handoffs and suppresses duplicate spam', () => {
  resetAntiSpamStateForTests();
  const baseNow = 1_700_000_000_000;

  const first = evaluateResumeHandoffAttempt({ conversationId: 'c_spam', userId: 'u_spam', nowMs: baseNow });
  assert.deepEqual(first, { stage: 'FIRST_HANDOFF', shouldTriggerDm: true });

  const second = evaluateResumeHandoffAttempt({ conversationId: 'c_spam', userId: 'u_spam', nowMs: baseNow + 10_000 });
  assert.deepEqual(second, { stage: 'REMINDER_NO_MENTION', shouldTriggerDm: false });

  const third = evaluateResumeHandoffAttempt({ conversationId: 'c_spam', userId: 'u_spam', nowMs: baseNow + 20_000 });
  assert.deepEqual(third, { stage: 'SILENT', shouldTriggerDm: false });

  const later = evaluateResumeHandoffAttempt({
    conversationId: 'c_spam_2',
    userId: 'u_spam',
    nowMs: baseNow + 20 * 60 * 1000,
  });
  assert.deepEqual(later, { stage: 'FIRST_HANDOFF', shouldTriggerDm: false });

  assert.equal(
    isDuplicateSpamMessage({ conversationId: 'c_dup', userId: 'u_dup', text: 'សួស្តី', nowMs: baseNow }),
    false,
  );
  assert.equal(
    isDuplicateSpamMessage({ conversationId: 'c_dup', userId: 'u_dup', text: 'សួស្តី', nowMs: baseNow + 5000 }),
    true,
  );
});

test('supports reading .docx, .pptx, and .xlsx attachments and extracts text from generated docx', async () => {
  assert.equal(isSupportedAttachmentMime(null, 'plan.docx', 'FILE').valid, true);
  assert.equal(isSupportedAttachmentMime(null, 'slides.pptx', 'FILE').valid, true);
  assert.equal(isSupportedAttachmentMime(null, 'budget.xlsx', 'FILE').valid, true);
  assert.equal(isSupportedAttachmentMime('application/octet-stream', null, 'FILE').valid, true);

  const prevKey = env.GEMINI_API_KEY;
  env.GEMINI_API_KEY = '';
  try {
    const doc = await generateDocumentFile({
      topic: 'School Website Architecture',
      lang: 'en',
    });
    const extracted = await extractOfficeXmlText(doc.buffer, doc.mimeType);
    assert.ok(extracted.includes('School Website Architecture'));
  } finally {
    env.GEMINI_API_KEY = prevKey;
  }
});

test('enforces Group Admin role on group AI settings and uses consistent bot identity', () => {
  assert.equal(
    isGroupSettingsAdmin({ conversationType: 'GROUP', senderId: 'u_member', senderRole: 'MEMBER' }),
    false,
  );
  assert.equal(
    isGroupSettingsAdmin({ conversationType: 'GROUP', senderId: 'u_member', senderRole: null }),
    false,
  );
  assert.equal(
    isGroupSettingsAdmin({ conversationType: 'GROUP', senderId: 'u_admin', senderRole: 'ADMIN' }),
    true,
  );
  assert.equal(
    isGroupSettingsAdmin({ conversationType: 'PRIVATE', senderId: 'u_member', senderRole: null }),
    true,
  );

  const personality = getDefaultPersonality();
  assert.equal(personality.username, '@in_love_assistance_bot');
  const sysPrompt = buildSystemPrompt('km');
  assert.ok(sysPrompt.includes('In Love Assistance'));
  assert.ok(sysPrompt.includes('@resume_builder_bot'));
  assert.ok(sysPrompt.includes('Heang Daro'));
  assert.ok(sysPrompt.includes('@heangdaro'));
  assert.ok(sysPrompt.includes('https://t.me/heangdaro'));
  assert.ok(sysPrompt.includes('https://www.facebook.com/share/1DWhy7m6sN/'));
  assert.ok(sysPrompt.includes('https://github.com/Heang-Daro'));
});

test('prevents interrupting human-to-human replies and detects natural-language intents', () => {
  const history = [
    {
      messageId: 'm_alice_1',
      senderId: 'u_alice',
      senderName: 'Alice',
      isBot: false,
      content: 'Hey Bob, are we meeting at 3pm?',
      sentAt: new Date(Date.now() - 20_000),
    },
  ];

  const humanReplyPayload: ChatInLoveWebhookPayload = {
    updateId: 'upd_h2h_1',
    message: {
      messageId: 'm_bob_1',
      chatId: 'conv_1',
      conversationId: 'conv_1',
      conversationType: 'GROUP',
      sender: { id: 'u_bob', name: 'Bob' },
      text: 'Yes Alice, see you in room 2!',
      replyToMessageId: 'm_alice_1',
      replyToSenderId: 'u_alice',
    },
  };

  const analysis = analyzeConversationContext({
    payload: humanReplyPayload,
    history,
    settings: baseSettings,
    botUserId: 'bot_1',
    botUsername: 'in_love_assistance_bot',
  });
  assert.equal(analysis.detectedIntent, 'HUMAN_TO_HUMAN');
  assert.equal(analysis.groupNeed, 'PREVENT_INTERRUPTION');
  assert.equal(analysis.referencedMessage?.messageId, 'm_alice_1');

  const stage1 = evaluateStage1Participation({
    payload: humanReplyPayload,
    settings: baseSettings,
    botUserId: 'bot_1',
    botUsername: 'in_love_assistance_bot',
    cooldownSeconds: 35,
    history,
  });
  assert.equal(stage1.action, 'STAY_SILENT');

  assert.equal(detectNaturalSkillHint('Create a presentation about Mobile Growth').hint, 'CREATE_PRESENTATION');
  assert.equal(detectNaturalSkillHint('ជួយបង្កើត slide អំពី ផែនការទីផ្សារ').hint, 'CREATE_PRESENTATION');
  assert.equal(detectNaturalSkillHint('Create a task: Fix login redirect').hint, 'CREATE_TASK');
  assert.equal(detectNaturalSkillHint('Can you summarize our discussion?').hint, 'SUMMARIZE');
  assert.equal(detectNaturalSkillHint('Create a resume for software engineer').hint, null);
});

test('integration: processIncomingWebhook handles natural-language flows and suppresses interruptions', async () => {
  const sentCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const originalFetch = globalThis.fetch;
  const originalToken = env.CHATINLOVE_BOT_TOKEN;
  const originalGeminiKey = env.GEMINI_API_KEY;
  env.CHATINLOVE_BOT_TOKEN = 'test_bot_token';
  env.GEMINI_API_KEY = '';
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const rawBody = typeof init?.body === 'string' ? init.body : '{}';
    sentCalls.push({ url, body: JSON.parse(rawBody) as Record<string, unknown> });
    return new Response(JSON.stringify({ id: 'msg_bot_1' }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    // 1. Human-to-human reply in group should stay silent (0 Bot API calls)
    await processIncomingWebhook({
      updateId: 'int_upd_silent_1',
      message: {
        messageId: 'int_msg_1',
        chatId: 'group_int_1',
        conversationId: 'group_int_1',
        conversationType: 'GROUP',
        sender: { id: 'u_bob', name: 'Bob' },
        text: 'Sure, let us grab coffee after standup!',
        replyToMessageId: 'm_prev',
        replyToSenderId: 'u_alice',
      },
    });
    const silentMsgCalls = sentCalls.filter((c) => c.url.endsWith('/api/bot-api/sendMessage'));
    const readCalls = sentCalls.filter((c) => c.url.endsWith('/api/bot-api/markRead'));
    assert.equal(silentMsgCalls.length, 0);
    assert.equal(readCalls.length, 1);

    // 2. Natural-language presentation request in private chat without slash command
    await processIncomingWebhook({
      updateId: 'int_upd_slides_1',
      message: {
        messageId: 'int_msg_2',
        chatId: 'priv_int_1',
        conversationId: 'priv_int_1',
        conversationType: 'PRIVATE',
        sender: { id: 'u_alice', name: 'Alice' },
        text: 'Create a presentation about Mobile Growth',
      },
    });
    const slidesMsgCalls = sentCalls.filter((c) => c.url.endsWith('/api/bot-api/sendMessage'));
    const typingCalls = sentCalls.filter((c) => c.url.endsWith('/api/bot-api/sendChatAction'));
    assert.equal(typingCalls.length, 1);
    assert.equal(typingCalls[0]?.body.action, 'TYPING');
    assert.equal(slidesMsgCalls.length, 1);
    assert.ok(String(slidesMsgCalls[0]?.body.text).includes('Mobile Growth'));
    assert.ok(Array.isArray(slidesMsgCalls[0]?.body.buttons));

    // 3. Natural-language task request in private chat without slash command
    await processIncomingWebhook({
      updateId: 'int_upd_task_1',
      message: {
        messageId: 'int_msg_3',
        chatId: 'priv_int_1',
        conversationId: 'priv_int_1',
        conversationType: 'PRIVATE',
        sender: { id: 'u_alice', name: 'Alice' },
        text: 'Create a task: Fix login redirect',
      },
    });
    const allMsgCalls = sentCalls.filter((c) => c.url.endsWith('/api/bot-api/sendMessage'));
    assert.equal(allMsgCalls.length, 2);
    assert.ok(String(allMsgCalls[1]?.body.text).includes('Fix login redirect'));
  } finally {
    env.CHATINLOVE_BOT_TOKEN = originalToken;
    env.GEMINI_API_KEY = originalGeminiKey;
    globalThis.fetch = originalFetch;
  }
});

test('supports audio/voice MIME types and detects voice conversation triggers', () => {
  assert.equal(isSupportedAttachmentMime('audio/ogg; codecs=opus', 'voice.ogg').valid, true);
  assert.equal(isSupportedAttachmentMime('application/octet-stream', 'note.m4a').valid, true);
  assert.equal(isSupportedAttachmentMime('video/webm', 'voice_recording', 'VOICE').valid, true);
  assert.equal(isSupportedAttachmentMime('application/octet-stream', 'blob', 'VOICE').valid, true);

  assert.equal(
    isIncomingVoiceMessage({
      messageId: 'm_v1',
      chatId: 'c1',
      sender: { id: 'u1', name: 'Alice' },
      messageType: 'VOICE',
      mimeType: 'audio/ogg',
    }),
    true,
  );
  assert.equal(
    shouldReplyWithVoice(
      {
        messageId: 'm_t1',
        chatId: 'c1',
        sender: { id: 'u1', name: 'Alice' },
      },
      'សូមឆ្លើយជាសំឡេង',
    ),
    true,
  );

  const groupVoiceRes = evaluateStage1Participation({
    payload: makePayload({
      text: '',
      messageType: 'VOICE',
      fileUrl: 'https://cdn.example.com/voice.webm',
      mimeType: 'audio/webm',
    }),
    settings: baseSettings,
    botUserId: 'bot_user_1',
    botUsername: 'in_love_assistance_bot',
    cooldownSeconds: 35,
  });
  assert.equal(groupVoiceRes.action, 'EVALUATE_AI');

  assert.equal(resolveTtsVoice('conv_voice_1').voiceId, 'Kore');
  setVoiceGender('conv_voice_1', 'male');
  assert.equal(resolveTtsVoice('conv_voice_1').voiceId, 'Puck');
  assert.equal(resolveTtsVoice('conv_voice_1', 'សូមឆ្លើយជាសំឡេងស្រី').voiceId, 'Kore');
  assert.equal(resolveTtsVoice('conv_voice_1', 'សូមឆ្លើយជាសម្លេងប្រុស').voiceId, 'Puck');
  assert.equal(
    shouldReplyWithVoice(
      { messageId: 'm_t2', chatId: 'c1', sender: { id: 'u1', name: 'Alice' } },
      'ចង់ស្ដាប់សម្លេងរបស់អ្នក',
    ),
    true,
  );

  assert.equal(resolveEdgeTtsVoice('female', 'km'), 'km-KH-SreymomNeural');
  assert.equal(resolveEdgeTtsVoice('male', 'km'), 'km-KH-PisethNeural');
  assert.equal(resolveEdgeTtsVoice('female', 'en'), 'en-US-AriaNeural');
  assert.equal(resolveEdgeTtsVoice('male', 'en'), 'en-US-GuyNeural');
});

test('synthesizeSpeechAudio calls In-Love-TTS-Service when TTS_SERVICE_URL is configured', async () => {
  const prevUrl = env.TTS_SERVICE_URL;
  const prevKey = env.TTS_SERVICE_API_KEY;
  const prevFetch = globalThis.fetch;
  env.TTS_SERVICE_URL = 'https://in-love-tts-service.onrender.com';
  env.TTS_SERVICE_API_KEY = 'tts_secret_123';

  let capturedUrl = '';
  let capturedApiKey = '';
  let capturedBody: Record<string, unknown> = {};
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    capturedUrl = typeof input === 'string' ? input : input.toString();
    const hdrs = init?.headers as Record<string, string> | undefined;
    capturedApiKey = hdrs?.['X-API-Key'] || '';
    capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    return new Response(Uint8Array.from([0x49, 0x44, 0x33, 0x04]), {
      status: 200,
      headers: { 'Content-Type': 'audio/mpeg' },
    });
  }) as typeof fetch;

  try {
    const audio = await synthesizeSpeechAudio('សួស្តីអ្នកទាំងអស់គ្នា', {
      gender: 'male',
      lang: 'km',
    });
    assert.ok(audio);
    assert.equal(capturedUrl, 'https://in-love-tts-service.onrender.com/api/tts');
    assert.equal(capturedApiKey, 'tts_secret_123');
    assert.equal(capturedBody.voice, 'km-KH-PisethNeural');
    assert.equal(audio.mimeType, 'audio/mpeg');
    assert.equal(audio.fileName, 'voice-reply.mp3');
  } finally {
    env.TTS_SERVICE_URL = prevUrl;
    env.TTS_SERVICE_API_KEY = prevKey;
    globalThis.fetch = prevFetch;
  }
});

test('analyzeAttachment supports IMAGE messageType without extension and sends X-Bot-Token for ChatInLove media', async () => {
  assert.deepEqual(isSupportedAttachmentMime(null, null, 'IMAGE'), {
    valid: true,
    normalizedMime: 'image/jpeg',
  });

  const prevBaseUrl = env.CHATINLOVE_API_BASE_URL;
  const prevBotToken = env.CHATINLOVE_BOT_TOKEN;
  const prevGeminiKey = env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;

  env.CHATINLOVE_API_BASE_URL = 'https://api.in-love.workers.dev';
  env.CHATINLOVE_BOT_TOKEN = 'bot_tok_test';
  env.GEMINI_API_KEY = 'gem_key_test';

  let mediaHeaders: Record<string, string> = {};
  let geminiMime = '';
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.startsWith('https://api.in-love.workers.dev/api/media/files/')) {
      mediaHeaders = (init?.headers as Record<string, string>) || {};
      return new Response(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]), {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }
    const body = JSON.parse(String(init?.body || '{}')) as {
      contents?: Array<{ parts?: Array<{ inlineData?: { mimeType?: string } }> }>;
    };
    geminiMime = body.contents?.[0]?.parts?.[1]?.inlineData?.mimeType || '';
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'នេះជារូបភាពសាកល្បង។' }] } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const result = await analyzeAttachment({
      fileUrl: '/api/media/files/opaque1234567890',
      messageType: 'IMAGE',
      lang: 'km',
    });
    assert.equal(mediaHeaders['X-Bot-Token'], 'bot_tok_test');
    assert.equal(geminiMime, 'image/png');
    assert.equal(result, 'នេះជារូបភាពសាកល្បង។');
  } finally {
    env.CHATINLOVE_API_BASE_URL = prevBaseUrl;
    env.CHATINLOVE_BOT_TOKEN = prevBotToken;
    env.GEMINI_API_KEY = prevGeminiKey;
    globalThis.fetch = prevFetch;
  }
});

test('detectNaturalSkillHint detects CREATE_DOCUMENT and generateDocumentFile creates downloadable file', async () => {
  assert.equal(detectNaturalSkillHint('ធ្វើជាឯកសារ ផែនការវេបសាយសាលា').hint, 'CREATE_DOCUMENT');
  assert.equal(detectNaturalSkillHint('Create a document for School Website Plan').hint, 'CREATE_DOCUMENT');

  const prevKey = env.GEMINI_API_KEY;
  env.GEMINI_API_KEY = '';
  try {
    const doc = await generateDocumentFile({
      topic: 'School Website Plan md',
      lang: 'km',
    });
    assert.equal(doc.format, 'md');
    assert.ok(doc.fileName.endsWith('.md'));
    assert.ok(doc.buffer.toString('utf8').includes('School Website Plan'));

    const defaultDoc = await generateDocumentFile({
      topic: 'ផែនការគម្រោង',
      lang: 'km',
    });
    assert.equal(defaultDoc.format, 'docx');
    assert.ok(defaultDoc.fileName.endsWith('.docx'));
    assert.equal(
      defaultDoc.mimeType,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    assert.equal(defaultDoc.buffer.subarray(0, 2).toString('utf8'), 'PK');
  } finally {
    env.GEMINI_API_KEY = prevKey;
  }
});

test('antiSpamGuard escalates repeated CV handoffs and suppresses duplicate spam', () => {
  resetAntiSpamStateForTests();
  const baseNow = 1_700_000_000_000;

  const first = evaluateResumeHandoffAttempt({ conversationId: 'c_spam', userId: 'u_spam', nowMs: baseNow });
  assert.deepEqual(first, { stage: 'FIRST_HANDOFF', shouldTriggerDm: true });

  const second = evaluateResumeHandoffAttempt({ conversationId: 'c_spam', userId: 'u_spam', nowMs: baseNow + 10_000 });
  assert.deepEqual(second, { stage: 'REMINDER_NO_MENTION', shouldTriggerDm: false });

  const third = evaluateResumeHandoffAttempt({ conversationId: 'c_spam', userId: 'u_spam', nowMs: baseNow + 20_000 });
  assert.deepEqual(third, { stage: 'SILENT', shouldTriggerDm: false });

  const later = evaluateResumeHandoffAttempt({
    conversationId: 'c_spam_2',
    userId: 'u_spam',
    nowMs: baseNow + 20 * 60 * 1000,
  });
  assert.deepEqual(later, { stage: 'FIRST_HANDOFF', shouldTriggerDm: false });

  assert.equal(
    isDuplicateSpamMessage({ conversationId: 'c_dup', userId: 'u_dup', text: 'សួស្តី', nowMs: baseNow }),
    false,
  );
  assert.equal(
    isDuplicateSpamMessage({ conversationId: 'c_dup', userId: 'u_dup', text: 'សួស្តី', nowMs: baseNow + 5000 }),
    true,
  );
});

test('supports reading .docx, .pptx, and .xlsx attachments and extracts text from generated docx', async () => {
  assert.equal(isSupportedAttachmentMime(null, 'plan.docx', 'FILE').valid, true);
  assert.equal(isSupportedAttachmentMime(null, 'slides.pptx', 'FILE').valid, true);
  assert.equal(isSupportedAttachmentMime(null, 'budget.xlsx', 'FILE').valid, true);
  assert.equal(isSupportedAttachmentMime('application/octet-stream', null, 'FILE').valid, true);

  const prevKey = env.GEMINI_API_KEY;
  env.GEMINI_API_KEY = '';
  try {
    const doc = await generateDocumentFile({
      topic: 'School Website Architecture',
      lang: 'en',
    });
    const extracted = await extractOfficeXmlText(doc.buffer, doc.mimeType);
    assert.ok(extracted.includes('School Website Architecture'));
  } finally {
    env.GEMINI_API_KEY = prevKey;
  }
});

test('detectNaturalSkillHint detects SING and TELL_STORY and generateSongOrStory works', async () => {
  assert.equal(detectNaturalSkillHint('ជួយច្រៀងបទស្នេហាបន្តិច').hint, 'SING');
  assert.equal(detectNaturalSkillHint('Sing a song about friendship').hint, 'SING');
  assert.equal(detectNaturalSkillHint('ជួយនិទានរឿងកូនចាបឱ្យស្ដាប់').hint, 'TELL_STORY');
  assert.equal(detectNaturalSkillHint('Tell me a bedtime story').hint, 'TELL_STORY');

  const prevKey = env.GEMINI_API_KEY;
  env.GEMINI_API_KEY = '';
  try {
    const song = await generateSongOrStory({ mode: 'SING', lang: 'km' });
    const story = await generateSongOrStory({ mode: 'STORY', lang: 'km' });
    assert.ok(song.length > 20);
    assert.ok(story.length > 40);
    assert.equal(isResumeOrCvRequest('សុំយោបល់កែ CV តិច'), true);
    assert.equal(isResumeOrCvRequest('ជួយមើល ស៊ីវី ខ្ញុំ'), true);
    assert.equal(isResumeOrCvRequest('How to format my resume?'), true);
    assert.equal(isResumeOrCvRequest('ជួយធ្វើផែនការវេបសាយសាលា'), false);
  } finally {
    env.GEMINI_API_KEY = prevKey;
  }
});

test('antiSpamGuard escalates repeated CV handoffs and suppresses duplicate spam', () => {
  resetAntiSpamStateForTests();
  const baseNow = 1_700_000_000_000;

  const first = evaluateResumeHandoffAttempt({ conversationId: 'c_spam', userId: 'u_spam', nowMs: baseNow });
  assert.deepEqual(first, { stage: 'FIRST_HANDOFF', shouldTriggerDm: true });

  const second = evaluateResumeHandoffAttempt({ conversationId: 'c_spam', userId: 'u_spam', nowMs: baseNow + 10_000 });
  assert.deepEqual(second, { stage: 'REMINDER_NO_MENTION', shouldTriggerDm: false });

  const third = evaluateResumeHandoffAttempt({ conversationId: 'c_spam', userId: 'u_spam', nowMs: baseNow + 20_000 });
  assert.deepEqual(third, { stage: 'SILENT', shouldTriggerDm: false });

  const later = evaluateResumeHandoffAttempt({
    conversationId: 'c_spam_2',
    userId: 'u_spam',
    nowMs: baseNow + 20 * 60 * 1000,
  });
  assert.deepEqual(later, { stage: 'FIRST_HANDOFF', shouldTriggerDm: false });

  assert.equal(
    isDuplicateSpamMessage({ conversationId: 'c_dup', userId: 'u_dup', text: 'សួស្តី', nowMs: baseNow }),
    false,
  );
  assert.equal(
    isDuplicateSpamMessage({ conversationId: 'c_dup', userId: 'u_dup', text: 'សួស្តី', nowMs: baseNow + 5000 }),
    true,
  );
});

test('supports reading .docx, .pptx, and .xlsx attachments and extracts text from generated docx', async () => {
  assert.equal(isSupportedAttachmentMime(null, 'plan.docx', 'FILE').valid, true);
  assert.equal(isSupportedAttachmentMime(null, 'slides.pptx', 'FILE').valid, true);
  assert.equal(isSupportedAttachmentMime(null, 'budget.xlsx', 'FILE').valid, true);
  assert.equal(isSupportedAttachmentMime('application/octet-stream', null, 'FILE').valid, true);

  const prevKey = env.GEMINI_API_KEY;
  env.GEMINI_API_KEY = '';
  try {
    const doc = await generateDocumentFile({
      topic: 'School Website Architecture',
      lang: 'en',
    });
    const extracted = await extractOfficeXmlText(doc.buffer, doc.mimeType);
    assert.ok(extracted.includes('School Website Architecture'));
  } finally {
    env.GEMINI_API_KEY = prevKey;
  }
});
