import { env } from '../config/env.js';
import { AiDecisionType, ChatInLoveWebhookPayload, ContextMessage, ConversationSettings } from '../types/webhook.js';
import { evaluateStage1Participation } from './adaptiveParticipation.js';
import { evaluateResumeHandoffAttempt, isDuplicateSpamMessage } from './antiSpamGuard.js';
import { analyzeConversationContext, ConversationContextAnalysis, isResumeOrCvRequest } from './conversationIntelligence.js';
import { analyzeAttachment } from './attachmentService.js';
import {
  handoffToOfficialBot,
  markBotRead,
  sendBotChatAction,
  sendBotMedia,
  sendBotMessage,
} from './botGatewayClient.js';
import {
  appendContextMessage,
  claimIncomingEvent,
  getOrCreateConversationSettings,
  getRecentContextMessages,
  logAiInteraction,
  markEventStatus,
  updateConversationSettings,
} from './contextStore.js';
import {
  containsThaiScript,
  detectLanguage,
  resolveConversationLanguage,
  sanitizeThaiScript,
  SupportedLang,
} from './languageDetector.js';
import {
  deleteScopedMemory,
  getUserMemoryConsent,
  listScopedMemories,
  MemoryItem,
  resolveIsolatedMemoryScope,
  saveMemory,
  setUserMemoryConsent,
} from './memoryEngine.js';
import { buildSystemPrompt, getCreatorSummary } from './personalityEngine.js';
import { generateDocumentFile } from './documentService.js';
import { generateSongOrStory } from './entertainmentService.js';
import { runTechnicalResearch } from './researchService.js';
import {
  createPresentationJob,
  formatOutlineMessage,
  generatePptxBuffer,
  getPresentationJob,
  revisePresentationJob,
  updatePresentationJobStatus,
} from './presentationService.js';
import {
  AiTask,
  createTask,
  formatTaskList,
  listTasks,
  markTaskDone,
  updateTaskMemberStatus,
} from './taskService.js';
import {
  detectRequestedVoiceGender,
  isAlwaysVoiceMode,
  isIncomingVoiceMessage,
  resolveTtsVoice,
  setAlwaysVoiceMode,
  setVoiceGender,
  shouldReplyWithVoice,
  synthesizeSpeechAudio,
  VoiceGender,
} from './voiceService.js';

interface GeminiDecisionOutput {
  decision: AiDecisionType;
  intent: string;
  reason: string;
  response: string | null;
  replyFormat?: 'TEXT' | 'VOICE';
  memoryToSave?: string | null;
  skillName?: 'CREATE_TASK' | 'CREATE_PRESENTATION' | 'CREATE_DOCUMENT' | 'SING' | 'TELL_STORY' | 'RESEARCH' | null;
  skillArgs?: { title?: string; topic?: string } | null;
}

const stripFences = (raw: string): string =>
  raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

async function sendTextOrVoiceReply(params: {
  chatId: string;
  text: string;
  preferVoice: boolean;
  voiceId?: string;
  gender?: VoiceGender;
  rate?: string;
}): Promise<void> {
  const safeText = containsThaiScript(params.text) ? sanitizeThaiScript(params.text) : params.text;
  if (!safeText) return;
  if (params.preferVoice) {
    const audio = await synthesizeSpeechAudio(safeText, {
      gender: params.gender,
      voice: params.voiceId,
      lang: detectLanguage(safeText),
      rate: params.rate,
    });
    if (audio) {
      await sendBotMedia({
        chatId: params.chatId,
        buffer: audio.buffer,
        fileName: audio.fileName,
        mimeType: audio.mimeType,
        messageType: 'VOICE',
      });
      return;
    }
  }
  await sendBotMessage({ chatId: params.chatId, text: safeText });
}

async function callGeminiOrchestrator(params: {
  lang: SupportedLang;
  isGroup: boolean;
  mustRespond: boolean;
  history: ContextMessage[];
  memories: MemoryItem[];
  tasks?: AiTask[];
  memoryAllowed: boolean;
  senderName: string;
  userText: string;
  analysis?: ConversationContextAnalysis;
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

    const hint = params.analysis?.naturalSkillHint;
    const topicOrTitle = params.analysis?.extractedTopicOrTitle || params.userText;
    if (hint === 'CREATE_PRESENTATION' && topicOrTitle) {
      return {
        decision: 'USE_SKILL',
        intent: 'PRESENTATION_REQUEST',
        reason: 'Natural-language presentation request without slash command',
        response: null,
        skillName: 'CREATE_PRESENTATION',
        skillArgs: { topic: topicOrTitle },
      };
    }
    if (hint === 'CREATE_DOCUMENT' && topicOrTitle) {
      return {
        decision: 'USE_SKILL',
        intent: 'DOCUMENT_REQUEST',
        reason: 'Natural-language document/file request without slash command',
        response: null,
        skillName: 'CREATE_DOCUMENT',
        skillArgs: { topic: topicOrTitle },
      };
    }
    if (hint === 'SING') {
      return {
        decision: 'USE_SKILL',
        intent: 'SING_SONG',
        reason: 'Natural-language singing request without slash command',
        response: null,
        skillName: 'SING',
        skillArgs: { topic: topicOrTitle },
      };
    }
    if (hint === 'TELL_STORY') {
      return {
        decision: 'USE_SKILL',
        intent: 'TELL_STORY',
        reason: 'Natural-language storytelling request without slash command',
        response: null,
        skillName: 'TELL_STORY',
        skillArgs: { topic: topicOrTitle },
      };
    }
    if (hint === 'CREATE_TASK' && topicOrTitle) {
      return {
        decision: 'USE_SKILL',
        intent: 'TASK_PLANNING',
        reason: 'Natural-language task request without slash command',
        response: null,
        skillName: 'CREATE_TASK',
        skillArgs: { title: topicOrTitle },
      };
    }
    if (hint === 'RESEARCH' && topicOrTitle) {
      return {
        decision: 'USE_SKILL',
        intent: 'RESEARCH_REQUEST',
        reason: 'Natural-language research request without slash command',
        response: null,
        skillName: 'RESEARCH',
        skillArgs: { topic: topicOrTitle },
      };
    }
    if (hint === 'SUMMARIZE' && params.history.length > 0) {
      const bullets = params.history
        .slice(-6)
        .map((m) => `• **${m.senderName}**: ${m.content.slice(0, 120)}`)
        .join('\n');
      return {
        decision: 'RESPOND',
        intent: 'SUMMARIZATION',
        reason: 'Natural-language summary request without slash command',
        response:
          params.lang === 'km'
            ? `📝 **សង្ខេបការពិភាក្សាថ្មីៗ៖**\n${bullets}`
            : `📝 **Recent Conversation Summary:**\n${bullets}`,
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
  const memoryBlock = params.memories.length
    ? params.memories.map((m) => `- [#${m.id} ${m.memoryType}] ${m.content}`).join('\n')
    : '(none)';
  const tasksBlock = params.tasks?.length
    ? params.tasks.map((t) => `- [${t.status}] ${t.title}`).join('\n')
    : '(none)';
  const analysisBlock = params.analysis
    ? [
        `PARTICIPANTS IN THREAD: ${params.analysis.participants.join(', ') || params.senderName}`,
        `DETECTED INTENT: ${params.analysis.detectedIntent}`,
        `GROUP NEED: ${params.analysis.groupNeed}`,
        `NATURAL SKILL HINT: ${params.analysis.naturalSkillHint || 'NONE'}`,
        params.analysis.referencedMessage
          ? `REPLIED-TO MESSAGE (${params.analysis.referencedMessage.senderName}): "${params.analysis.referencedMessage.content}"`
          : null,
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const userPrompt = `CONVERSATION TYPE: ${params.isGroup ? 'GROUP' : 'PRIVATE'}
STAGE 1 TRIGGER: ${params.mustRespond ? 'MUST_RESPOND (user addressed AI directly or private chat)' : 'EVALUATE_AI (unmentioned group message — chime in naturally like a friendly human teammate if there is an idea, update, question, mood, or topic where you can react warmly, add a helpful thought, or ask a light follow-up; stay silent only for pure 1-word banter or private two-person exchanges)'}
MEMORY CONSENT: ${params.memoryAllowed ? 'ALLOWED' : 'DISABLED'}
${analysisBlock ? `\nCONVERSATION INTELLIGENCE:\n${analysisBlock}\n` : ''}
APPROVED SCOPED MEMORIES:
${memoryBlock}

ACTIVE TASKS IN THIS CONVERSATION:
${tasksBlock}

RECENT CHAT CONTEXT:
${transcript || '(none)'}

LATEST MESSAGE from ${params.senderName}:
"${params.userText}"

Return STRICT JSON ONLY (no markdown fences):
{
  "decision": "${params.mustRespond ? 'RESPOND | USE_SKILL | ASK_CLARIFICATION' : 'RESPOND | STAY_SILENT'}",
  "intent": "short_snake_case_intent",
  "reason": "brief internal explanation",
  "response": "string or null (MUST be null when decision is STAY_SILENT)",
  "replyFormat": "TEXT | VOICE (choose VOICE whenever the user asks to hear your voice, wants a story/greeting spoken aloud, or a spoken reply feels warmer and more natural; otherwise TEXT). IMPORTANT: When replyFormat is VOICE (or the user sent a voice note), write 'response' like natural, warm SPOKEN conversation—short rhythmic sentences, natural pauses, NO emojis, NO bullet lists, NO markdown, NO URLs.",
  "memoryToSave": "optional concise durable fact/preference worth remembering (ONLY if MEMORY CONSENT is ALLOWED and genuinely useful long-term, else null)",
  "skillName": "CREATE_TASK | CREATE_PRESENTATION | CREATE_DOCUMENT | SING | TELL_STORY | RESEARCH | null (only when decision is USE_SKILL — ONLY use CREATE_DOCUMENT after the plan/solution has been discussed and agreed upon with the user or when the user explicitly confirms to generate the file now; otherwise use RESPOND to discuss/verify first)",
  "skillArgs": { "title": "task title if CREATE_TASK", "topic": "topic or theme if CREATE_PRESENTATION, CREATE_DOCUMENT, SING, TELL_STORY, or RESEARCH" }
}`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
  const body = JSON.stringify({
    contents: [
      {
        role: 'user',
        parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }],
      },
    ],
    generationConfig: {
      temperature: 0.7,
      responseMimeType: 'application/json',
    },
  });

  let lastStatus = 0;
  let lastErrText = '';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body,
      });

      if (res.ok) {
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

        const rawResponseText = parsed.response ? String(parsed.response).trim() : null;
        const cleanResponseText =
          rawResponseText && containsThaiScript(rawResponseText)
            ? sanitizeThaiScript(rawResponseText) || null
            : rawResponseText;

        return {
          decision: decision === 'STAY_SILENT' ? 'RESPOND' : decision,
          intent: parsed.intent || 'CONVERSATION',
          reason: parsed.reason || 'Generated response',
          response: cleanResponseText,
          replyFormat: parsed.replyFormat === 'VOICE' ? 'VOICE' : 'TEXT',
          memoryToSave: parsed.memoryToSave ? String(parsed.memoryToSave).trim() : null,
          skillName: parsed.skillName || null,
          skillArgs: parsed.skillArgs || null,
        };
      }

      lastStatus = res.status;
      lastErrText = await res.text().catch(() => '');
      if ((res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      throw new Error(`Gemini API failed (${res.status}): ${lastErrText.slice(0, 200)}`);
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new Error(`Gemini API failed (${lastStatus}): ${lastErrText.slice(0, 200)}`);
}

export function isGroupSettingsAdmin(params: {
  conversationType: 'PRIVATE' | 'GROUP';
  senderId: string;
  senderRole?: string | null;
}): boolean {
  if (params.conversationType === 'PRIVATE') {
    return true;
  }
  const normalizedRole = (params.senderRole || '').trim().toUpperCase();
  if (normalizedRole === 'ADMIN' || normalizedRole === 'OWNER') {
    return true;
  }
  const allowList = env.GROUP_ADMIN_USER_IDS.split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return allowList.includes(params.senderId);
}

async function handleBuiltInCommand(
  text: string,
  settings: ConversationSettings,
  senderId: string,
  senderRole: string | null | undefined,
  messageId: string,
  lang: SupportedLang,
  chatId: string,
): Promise<boolean> {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  const scope = resolveIsolatedMemoryScope({
    conversationType: settings.conversationType,
    conversationId: settings.conversationId,
    userId: senderId,
  });

  if (lower === '/start' || lower === '/help') {
    const botHandle = `@${env.CHATINLOVE_BOT_USERNAME.replace(/^@/, '')}`;
    const msg =
      lang === 'km'
        ? `សួស្តី! ខ្ញុំគឺ In Love Assistance (${botHandle}) 😊\n` +
          'អ្នកមិនចាំបាច់ចេះប្រើ command អ្វីទេ — គ្រាន់តែនិយាយ ឬវាយអក្សរធម្មតាជាមួយខ្ញុំដូចមិត្តរួមក្រុម៖\n' +
          '• ផ្ញើសារសំឡេង ឬសុំឱ្យខ្ញុំនិយាយជាសំឡេងប្រុស/ស្រី\n' +
          '• ផ្ញើរូបភាព PDF ឬឯកសារឱ្យខ្ញុំជួយមើល និងពន្យល់\n' +
          '• សុំឱ្យជួយធ្វើឯកសារ Word (.docx) ឬស្លាយ (.pptx)\n' +
          '• សុំឱ្យច្រៀង និទានរឿង សង្ខេបការសន្ទនា ឬរៀបចំការងារក្នុងក្រុម'
        : `Hey there! I'm In Love Assistance (${botHandle}) 😊\n` +
          'No commands needed—just talk or write naturally like a teammate:\n' +
          '• Send voice notes or ask me to reply in a male or female voice\n' +
          '• Send images, PDFs, or files for me to read and explain\n' +
          '• Ask me to create a Word document (.docx) or PowerPoint slides (.pptx)\n' +
          '• Ask me to sing a song, tell a story, summarize chat, or track team tasks';
    await sendBotMessage({ chatId, text: msg });
    return true;
  }

  if (lower === '/about' || lower === '/creator') {
    await sendBotMessage({ chatId, text: getCreatorSummary(lang) });
    return true;
  }

  if (lower === '/memory off') {
    await setUserMemoryConsent(senderId, false);
    await sendBotMessage({
      chatId,
      text: lang === 'km'
        ? '🔒 បានបិទការចងចាំ (Memory) សម្រាប់គណនីរបស់អ្នក។'
        : '🔒 Memory saving is now **OFF** for your account.',
    });
    return true;
  }

  if (lower === '/memory on') {
    await setUserMemoryConsent(senderId, true);
    await sendBotMessage({
      chatId,
      text: lang === 'km'
        ? '🧠 បានបើកការចងចាំ (Memory) សម្រាប់គណនីរបស់អ្នក។'
        : '🧠 Memory saving is now **ON** for your account.',
    });
    return true;
  }

  if (lower.startsWith('/remember ')) {
    const fact = trimmed.slice(10).trim();
    if (!fact) return false;
    const saved = await saveMemory({
      ...scope,
      memoryType: 'FACT',
      content: fact,
      sourceMessageId: messageId,
      createdBy: senderId,
    });
    await sendBotMessage({
      chatId,
      text: lang === 'km'
        ? `🧠 បានចងចាំ (#${saved.id}): "${saved.content}"`
        : `🧠 Remembered (#${saved.id}): "${saved.content}"`,
    });
    return true;
  }

  if (lower === '/memories') {
    const items = await listScopedMemories(scope.scopeType, scope.scopeId, 10);
    const msg = items.length
      ? items.map((m) => `• #${m.id}: ${m.content}`).join('\n')
      : lang === 'km'
        ? 'មិនទាន់មានការចងចាំណាមួយនៅក្នុងឆាតនេះទេ។'
        : 'No memories stored for this scope yet.';
    await sendBotMessage({ chatId, text: msg });
    return true;
  }

  if (lower.startsWith('/forget ')) {
    const id = Number.parseInt(trimmed.slice(8).trim(), 10);
    const deleted = Number.isFinite(id) ? await deleteScopedMemory(id, scope.scopeType, scope.scopeId) : false;
    await sendBotMessage({
      chatId,
      text: deleted
        ? (lang === 'km' ? `🗑️ បានលុបការចងចាំ #${id} រួចរាល់។` : `🗑️ Forgot memory #${id}.`)
        : (lang === 'km' ? 'រកមិនឃើញលេខសម្គាល់ការចងចាំនោះទេ។' : 'Memory ID not found in this scope.'),
    });
    return true;
  }

  if (lower === '/ai mode mentions' || lower === '/ai mentions') {
    if (!isGroupSettingsAdmin({ conversationType: settings.conversationType, senderId, senderRole })) {
      await sendBotMessage({
        chatId,
        text: lang === 'km'
          ? '🔒 មានតែ Group Admin ប៉ុណ្ណោះដែលអាចប្តូរការកំណត់ AI Mode ក្នុង Group នេះបាន។'
          : '🔒 Only a Group Admin can change AI Mode settings in this group.',
      });
      return true;
    }
    const botHandle = `@${env.CHATINLOVE_BOT_USERNAME.replace(/^@/, '')}`;
    await updateConversationSettings(settings.conversationId, { adaptiveMode: false });
    await sendBotMessage({
      chatId,
      text: lang === 'km'
        ? `✅ បានប្តូរទៅ **Mentions Only** — ខ្ញុំនឹងឆ្លើយតបតែពេលអ្នក \`${botHandle}\` ឬ Reply មកខ្ញុំប៉ុណ្ណោះ។`
        : `✅ Switched to **Mentions Only** — I will only reply when mentioned (\`${botHandle}\`) or replied to.`,
    });
    return true;
  }

  if (lower === '/ai mode adaptive' || lower === '/ai adaptive') {
    if (!isGroupSettingsAdmin({ conversationType: settings.conversationType, senderId, senderRole })) {
      await sendBotMessage({
        chatId,
        text: lang === 'km'
          ? '🔒 មានតែ Group Admin ប៉ុណ្ណោះដែលអាចប្តូរការកំណត់ AI Mode ក្នុង Group នេះបាន។'
          : '🔒 Only a Group Admin can change AI Mode settings in this group.',
      });
      return true;
    }
    await updateConversationSettings(settings.conversationId, { adaptiveMode: true });
    await sendBotMessage({
      chatId,
      text: lang === 'km'
        ? '✅ បានប្តូរទៅ **Adaptive Mode** — ខ្ញុំនឹងចូលរួមជួយក្រុមដោយឆ្លាតវៃនៅពេលចាំបាច់។'
        : '✅ Switched to **Adaptive Mode** — I will participate naturally when helpful.',
    });
    return true;
  }

  if (lower === '/tasks') {
    const tasks = await listTasks(settings.conversationId, 15);
    await sendBotMessage({
      chatId,
      text: formatTaskList(tasks, lang),
    });
    return true;
  }

  if (lower.startsWith('/task add ')) {
    const title = trimmed.slice(10).trim();
    if (!title) return false;
    const task = await createTask({
      conversationId: settings.conversationId,
      title,
      createdBy: senderId,
    });
    await sendBotMessage({
      chatId,
      text: lang === 'km'
        ? `📌 **សំណើការងារថ្មី:** ${task.title}\nតើអ្នកណាអាចទទួលធ្វើការងារនេះបាន?`
        : `📌 **Proposed Task:** ${task.title}\nWho would like to take this on?`,
      buttons: [
        [
          { text: lang === 'km' ? '✅ ទទួលធ្វើ' : '✅ Accept', callbackData: `task:accept:${task.id}` },
          { text: lang === 'km' ? '❌ បដិសេធ' : '❌ Decline', callbackData: `task:decline:${task.id}` },
        ],
      ],
    });
    return true;
  }

  if (lower === '/summary') {
    const recent = await getRecentContextMessages(settings.conversationId, 25);
    if (recent.length === 0) {
      await sendBotMessage({
        chatId,
        text: lang === 'km'
          ? 'មិនទាន់មានប្រវត្តិសារគ្រប់គ្រាន់សម្រាប់សង្ខេបទេ។'
          : 'Not enough recent messages to summarize yet.',
      });
      return true;
    }
    const transcript = recent.map((m) => `${m.senderName}: ${m.content}`).join('\n');
    const summaryResult = await callGeminiOrchestrator({
      lang,
      isGroup: settings.conversationType === 'GROUP',
      mustRespond: true,
      history: recent,
      memories: [],
      memoryAllowed: false,
      senderName: 'Team',
      userText:
        lang === 'km'
          ? `សូមសង្ខេបការពិភាក្សាខាងក្រោមជាចំណុចសំខាន់ៗ និងជំហានបន្ទាប់:\n${transcript}`
          : `Summarize the key points, decisions, and next steps from this conversation:\n${transcript}`,
    });
    await sendBotMessage({
      chatId,
      text: summaryResult.response || (lang === 'km' ? 'សង្ខេបការសន្ទនារួចរាល់។' : 'Summary complete.'),
    });
    return true;
  }

  if (lower.startsWith('/slides')) {
    const topic = trimmed.slice(7).trim();
    if (!topic) {
      await sendBotMessage({
        chatId,
        text: lang === 'km'
          ? 'សូមបញ្ចូលប្រធានបទ! ឧទាហរណ៍៖ `/slides ផែនការទីផ្សារ Q3`'
          : 'Please provide a topic! Example: `/slides AI Product Strategy 2026`',
      });
      return true;
    }
    const job = await createPresentationJob({
      conversationId: settings.conversationId,
      userId: senderId,
      topic,
      lang,
    });
    await sendBotMessage({
      chatId,
      text: formatOutlineMessage(job),
      buttons: [
        [
          { text: '✅ Generate .pptx', callbackData: `slides:approve:${job.id}` },
          { text: '✏️ Revise Outline', callbackData: `slides:revise:${job.id}` },
        ],
      ],
    });
    return true;
  }

  if (lower.startsWith('/research')) {
    const topic = trimmed.slice(9).trim();
    if (!topic) {
      await sendBotMessage({
        chatId,
        text: lang === 'km'
          ? 'សូមបញ្ចូលប្រធានបទសម្រាប់ស្រាវជ្រាវ! ឧទាហរណ៍៖ `/research PostgreSQL vs MongoDB`'
          : 'Please provide a topic to research! Example: `/research PostgreSQL vs MongoDB`',
      });
      return true;
    }
    void sendBotChatAction({ chatId, action: 'TYPING' });
    const report = await runTechnicalResearch(topic, lang);
    await sendBotMessage({ chatId, text: report.markdown });
    return true;
  }

  if (lower.startsWith('/doc') || lower.startsWith('/file')) {
    const docArg = trimmed.replace(/^\/(?:doc|file)\b/i, '').trim();
    if (!docArg) {
      await sendBotMessage({
        chatId,
        text: lang === 'km'
          ? '📄 សូមបញ្ជាក់ប្រធានបទ ឧ. `/doc ផែនការគម្រោងវេបសាយសាលា` ឬ `/doc md ផែនការគម្រោង`'
          : '📄 Please provide a topic, e.g. `/doc School Website Plan` or `/doc md Project Spec`',
      });
      return true;
    }
    void sendBotChatAction({ chatId, action: 'TYPING' });
    const generated = await generateDocumentFile({ topic: docArg, lang });
    await sendBotMedia({
      chatId,
      buffer: generated.buffer,
      fileName: generated.fileName,
      mimeType: generated.mimeType,
      messageType: 'FILE',
      caption: lang === 'km' ? `📄 ឯកសារ "${generated.fileName}" រួចរាល់ហើយ!` : `📄 Document "${generated.fileName}" is ready!`,
    });
    return true;
  }

  if (lower.startsWith('/sing') || lower.startsWith('/story')) {
    const isSing = lower.startsWith('/sing');
    const topicArg = trimmed.replace(/^\/(?:sing|story)\b/i, '').trim();
    void sendBotChatAction({ chatId, action: 'RECORD_VOICE' });
    const voice = resolveTtsVoice(settings.conversationId, topicArg);
    const performed = await generateSongOrStory({
      mode: isSing ? 'SING' : 'STORY',
      topic: topicArg,
      lang,
    });
    if (isSing) {
      await sendBotMessage({ chatId, text: `🎶 ${performed}` });
    }
    await sendTextOrVoiceReply({
      chatId,
      text: performed,
      preferVoice: true,
      voiceId: voice.voiceId,
      gender: voice.gender,
      rate: isSing ? '-12%' : '-8%',
    });
    return true;
  }

  if (lower.startsWith('/voice')) {
    const speechArg = trimmed.slice(6).trim();
    if (!speechArg) {
      await sendBotMessage({
        chatId,
        text: lang === 'km'
          ? '🎙️ ប្រើ `/voice male` (សំឡេងប្រុស), `/voice female` (សំឡេងស្រី), ឬ `/voice <អត្ថបទ>` ដើម្បីឱ្យខ្ញុំនិយាយ!'
          : '🎙️ Use `/voice male`, `/voice female`, or `/voice <text>` to speak!',
      });
      return true;
    }

    if (/^(on|always)$/i.test(speechArg)) {
      setAlwaysVoiceMode(settings.conversationId, true);
      await sendBotMessage({
        chatId,
        text: lang === 'km'
          ? '🎙️ បានបើក **Auto Voice Mode** — ខ្ញុំនឹងឆ្លើយតបជាសំឡេងទាំងពេលអ្នកវាយអក្សរ!'
          : '🎙️ **Auto Voice Mode ON** — I will now reply with voice even to text messages!',
      });
      return true;
    }

    if (/^(off|auto)$/i.test(speechArg)) {
      setAlwaysVoiceMode(settings.conversationId, false);
      await sendBotMessage({
        chatId,
        text: lang === 'km'
          ? '💬 បានប្តូរទៅ **Smart Voice Mode** — ខ្ញុំនឹងឆ្លើយជា Text ឬ Voice តាមបរិបទសន្ទនា។'
          : '💬 **Smart Voice Mode** — I will flexibly choose between text and voice based on context.',
      });
      return true;
    }

    if (/^(male|ប្រុស)$/i.test(speechArg)) {
      setVoiceGender(settings.conversationId, 'male');
      await sendBotMessage({
        chatId,
        text: lang === 'km'
          ? `✅ បានប្តូរទៅ **សំឡេងប្រុស** (${env.GEMINI_TTS_VOICE_MALE}) សម្រាប់ការឆ្លើយតបជាសំឡេង!`
          : `✅ Switched to **Male voice** (${env.GEMINI_TTS_VOICE_MALE}) for voice replies!`,
      });
      return true;
    }

    if (/^(female|ស្រី)$/i.test(speechArg)) {
      setVoiceGender(settings.conversationId, 'female');
      await sendBotMessage({
        chatId,
        text: lang === 'km'
          ? `✅ បានប្តូរទៅ **សំឡេងស្រី** (${env.GEMINI_TTS_VOICE_FEMALE}) សម្រាប់ការឆ្លើយតបជាសំឡេង!`
          : `✅ Switched to **Female voice** (${env.GEMINI_TTS_VOICE_FEMALE}) for voice replies!`,
      });
      return true;
    }

    const { gender, voiceId } = resolveTtsVoice(settings.conversationId, speechArg);
    const cleanSpeech = speechArg.replace(/^(?:male|female|ប្រុស|ស្រី)\s+/i, '').trim() || speechArg;
    void sendBotChatAction({ chatId, action: 'RECORD_VOICE' });
    const audio = await synthesizeSpeechAudio(cleanSpeech, {
      gender,
      voice: voiceId,
      lang: detectLanguage(cleanSpeech),
    });
    if (audio) {
      await sendBotMedia({
        chatId,
        buffer: audio.buffer,
        fileName: audio.fileName,
        mimeType: audio.mimeType,
        messageType: 'VOICE',
      });
    } else {
      await sendBotMessage({ chatId, text: cleanSpeech });
    }
    return true;
  }

  return false;
}

async function handleInlineCallback(
  callbackData: string,
  senderId: string,
  senderName: string,
  lang: SupportedLang,
  chatId: string,
): Promise<boolean> {
  if (callbackData.startsWith('task:accept:')) {
    const taskId = callbackData.slice('task:accept:'.length).trim();
    const updated = await updateTaskMemberStatus({
      taskId,
      userId: senderId,
      userName: senderName,
      memberStatus: 'ACCEPTED',
    });
    if (!updated) return false;
    await sendBotMessage({
      chatId,
      text: lang === 'km'
        ? `✅ **${senderName}** បានទទួលធ្វើការងារ៖ **${updated.title}**`
        : `✅ **${senderName}** accepted task: **${updated.title}**`,
      buttons: [[{ text: lang === 'km' ? '🏁 បញ្ចប់រួចរាល់' : '🏁 Mark Done', callbackData: `task:done:${updated.id}` }]],
    });
    return true;
  }

  if (callbackData.startsWith('task:decline:')) {
    const taskId = callbackData.slice('task:decline:'.length).trim();
    const updated = await updateTaskMemberStatus({
      taskId,
      userId: senderId,
      userName: senderName,
      memberStatus: 'DECLINED',
    });
    if (!updated) return false;
    await sendBotMessage({
      chatId,
      text: lang === 'km'
        ? `⚪ **${senderName}** បានបដិសេធការងារ៖ **${updated.title}**`
        : `⚪ **${senderName}** declined task: **${updated.title}**`,
    });
    return true;
  }

  if (callbackData.startsWith('task:done:')) {
    const taskId = callbackData.slice('task:done:'.length).trim();
    const updated = await markTaskDone(taskId, senderId, senderName);
    if (!updated) return false;
    await sendBotMessage({
      chatId,
      text: lang === 'km'
        ? `🎉 ការងារ **${updated.title}** ត្រូវបានបញ្ចប់ដោយ **${senderName}**!`
        : `🎉 Task **${updated.title}** marked DONE by **${senderName}**!`,
    });
    return true;
  }

  if (callbackData.startsWith('slides:approve:')) {
    const jobId = callbackData.slice('slides:approve:'.length).trim();
    const job = await getPresentationJob(jobId);
    if (!job) {
      await sendBotMessage({
        chatId,
        text: lang === 'km' ? 'រកមិនឃើញគម្រោងស្លាយនេះទេ។' : 'Presentation outline job not found.',
      });
      return true;
    }
    if (job.status === 'RUNNING') {
      return true;
    }

    await updatePresentationJobStatus(jobId, 'RUNNING');
    try {
      const buffer = await generatePptxBuffer(job.outline);
      const safeName =
        job.outline.title
          .replace(/[^\w\s-]/g, '')
          .trim()
          .replace(/\s+/g, '_')
          .slice(0, 48) || 'presentation';
      await sendBotMedia({
        chatId,
        buffer,
        fileName: `${safeName}.pptx`,
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        messageType: 'FILE',
        caption:
          job.outline.lang === 'km'
            ? `📊 ឯកសារ PowerPoint សម្រាប់ "${job.outline.title}" រួចរាល់ហើយ!`
            : `📊 Your PowerPoint presentation "${job.outline.title}" is ready!`,
      });
      await updatePresentationJobStatus(jobId, 'COMPLETED');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await updatePresentationJobStatus(jobId, 'FAILED', message);
      await sendBotMessage({
        chatId,
        text: lang === 'km'
          ? `❌ មានបញ្ហាក្នុងការបង្កើត .pptx: ${message}`
          : `❌ Failed to generate .pptx: ${message}`,
      });
    }
    return true;
  }

  if (callbackData.startsWith('slides:revise:')) {
    const jobId = callbackData.slice('slides:revise:'.length).trim();
    const revised = await revisePresentationJob(jobId);
    if (!revised) return false;
    await sendBotMessage({
      chatId,
      text: formatOutlineMessage(revised),
      buttons: [
        [
          { text: '✅ Generate .pptx', callbackData: `slides:approve:${revised.id}` },
          { text: '✏️ Revise Outline', callbackData: `slides:revise:${revised.id}` },
        ],
      ],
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

    // Mark conversation messages as read whenever the bot processes an incoming message
    if (settings.enabled && !msg.sender.isBot && senderId !== env.CHATINLOVE_BOT_USER_ID) {
      void markBotRead({ chatId });
    }

    let lang = resolveConversationLanguage(text);

    // 1.5 Inline button callbacks (Tasks & Slides)
    if (
      msg.callbackData &&
      (await handleInlineCallback(
        msg.callbackData,
        senderId,
        msg.sender.name || 'Member',
        lang,
        chatId,
      ))
    ) {
      await updateConversationSettings(conversationId, { lastBotReplyAt: new Date() });
      await markEventStatus(payload.updateId, 'PROCESSED');
      return;
    }

    // Built-in slash commands (/start, /help, /tasks, /task add, /summary, /slides, /ai mode ..., /remember, /memories, /forget, /memory)
    if (text.startsWith('/') && (await handleBuiltInCommand(text, settings, senderId, msg.sender.role, msg.messageId, lang, chatId))) {
      await updateConversationSettings(conversationId, { lastBotReplyAt: new Date() });
      await markEventStatus(payload.updateId, 'PROCESSED');
      return;
    }

    // 2. Load recent conversation context & run Stage 1 Conversation Intelligence filter
    const history = await getRecentContextMessages(conversationId, env.CONTEXT_WINDOW_MESSAGES);
    lang = resolveConversationLanguage(text, history);
    const stage1 = evaluateStage1Participation({
      payload,
      settings,
      botUserId: env.CHATINLOVE_BOT_USER_ID,
      botUsername: env.CHATINLOVE_BOT_USERNAME,
      cooldownSeconds: env.GROUP_COOLDOWN_SECONDS,
      history,
    });

    if (stage1.action === 'STAY_SILENT') {
      await logAiInteraction({
        conversationId,
        userId: senderId,
        inputMessageId: msg.messageId,
        decision: 'STAY_SILENT',
        intent: stage1.analysis?.detectedIntent || 'STAGE1_FILTER',
        reason: stage1.reason,
        responseText: null,
      });
      await markEventStatus(payload.updateId, 'SILENT');
      return;
    }

    // Broadcast typing / voice-recording indicator immediately when responding directly
    const wantsVoiceReply =
      shouldReplyWithVoice(msg, text) || isAlwaysVoiceMode(conversationId);
    const requestedGender = detectRequestedVoiceGender(text);
    if (requestedGender) {
      setVoiceGender(conversationId, requestedGender);
    }
    const activeVoice = resolveTtsVoice(conversationId, text);
    if (stage1.action === 'MUST_RESPOND') {
      void sendBotChatAction({
        chatId,
        action: isIncomingVoiceMessage(msg) || wantsVoiceReply ? 'RECORD_VOICE' : 'TYPING',
      });
    }

    // 2.4 Strict CV/Resume handoff — zero tips/hints, with anti-spam escalation & DM cooldown
    if (isResumeOrCvRequest(text) || isResumeOrCvRequest(msg.fileName || '')) {
      const handoffPlan = evaluateResumeHandoffAttempt({
        conversationId,
        userId: senderId,
      });

      if (handoffPlan.stage === 'SILENT') {
        await logAiInteraction({
          conversationId,
          userId: senderId,
          inputMessageId: msg.messageId,
          decision: 'STAY_SILENT',
          intent: 'RESUME_SPAM_SUPPRESSED',
          reason: 'Repeated CV/Resume spam from same user within cooldown window',
          responseText: null,
        });
        await markEventStatus(payload.updateId, 'SILENT');
        return;
      }

      const resumeHandle = `@${env.RESUME_BOT_USERNAME.replace(/^@/, '')}`;
      let handoffText: string;
      if (handoffPlan.stage === 'REMINDER_NO_MENTION') {
        handoffText =
          lang === 'km'
            ? 'ខ្ញុំបានជូនដំណឹងទៅខាង Resume Builder រួចហើយណា! សូមចូលឆាតជាមួយគាត់ផ្ទាល់ ឬបើមានការងារផ្សេងទៀតក្រៅពី CV អាចប្រាប់ខ្ញុំបាន 😊'
            : 'I have already forwarded you to Resume Builder! Please message them directly—or let me know if I can help you with anything other than a CV 😊';
      } else {
        handoffText =
          lang === 'km'
            ? `ចំពោះរាល់ការងារដែលទាក់ទងនឹង CV ឬប្រវត្តិរូបសង្ខេប (Resume) សូមទាក់ទងទៅកាន់ ${resumeHandle} ដោយផ្ទាល់ណា! ខាងគាត់ជាអ្នកទទួលបន្ទុកផ្នែកនេះទាំងស្រុង — ខ្ញុំបានជូនដំណឹងទៅគាត់ឱ្យផ្ញើសារជួយអ្នកផ្ទាល់ហើយ។`
            : `For anything related to CVs or resumes, please message ${resumeHandle} directly—they handle all CV and resume requests, and I have notified them to message you directly!`;
        if (handoffPlan.shouldTriggerDm) {
          const greetingText =
            lang === 'km'
              ? `សួស្តី ${msg.sender.name || 'មិត្ត'}! In Love Assistance បានប្រាប់ខ្ញុំថាអ្នកកំពុងត្រូវការជំនួយរឿង CV/Resume 💼 តើអ្នកចង់បង្កើត CV ថ្មី ឬកែសម្រួល CV ដែលមានស្រាប់?`
              : `Hi ${msg.sender.name || 'there'}! In Love Assistance let me know you need help with a CV/Resume 💼 Would you like to create a new resume or update an existing one?`;
          void handoffToOfficialBot({
            targetBotUsername: env.RESUME_BOT_USERNAME,
            targetUserId: senderId,
            sourceConversationId: conversationId,
            userMessage: text,
            greetingText,
          });
        }
      }

      await sendTextOrVoiceReply({
        chatId,
        text: handoffText,
        preferVoice: wantsVoiceReply,
        voiceId: activeVoice.voiceId,
        gender: activeVoice.gender,
      });
      await appendContextMessage(conversationId, {
        messageId: `bot_${payload.updateId}`,
        senderId: env.CHATINLOVE_BOT_USER_ID || env.CHATINLOVE_BOT_USERNAME,
        senderName: 'In Love AI',
        isBot: true,
        content: handoffText,
        sentAt: new Date(),
      });
      await updateConversationSettings(conversationId, { lastBotReplyAt: new Date() });
      await logAiInteraction({
        conversationId,
        userId: senderId,
        inputMessageId: msg.messageId,
        decision: 'RESPOND',
        intent: handoffPlan.stage === 'REMINDER_NO_MENTION' ? 'RESUME_BOT_REMINDER' : 'RESUME_BOT_HANDOFF',
        reason: `Strict CV/Resume boundary (${handoffPlan.stage})`,
        responseText: handoffText,
      });
      await markEventStatus(payload.updateId, 'PROCESSED');
      return;
    }

    // 2.4b Duplicate-message spam guard (suppress identical repeated messages within 2 minutes)
    if (isDuplicateSpamMessage({ conversationId, userId: senderId, text })) {
      await logAiInteraction({
        conversationId,
        userId: senderId,
        inputMessageId: msg.messageId,
        decision: 'STAY_SILENT',
        intent: 'DUPLICATE_SPAM_SUPPRESSED',
        reason: 'Identical repeated message from same user within 2 minutes',
        responseText: null,
      });
      await markEventStatus(payload.updateId, 'SILENT');
      return;
    }

    // 2.5 Attachment & Voice Note analysis (FR-14: Images, Audio/Voice, PDFs, Text files)
    if (msg.fileUrl) {
      const voiceLang =
        !text && history.some((m) => detectLanguage(m.content) === 'km') ? 'km' : lang;
      const recentHistoryText = history
        .slice(-6)
        .map((m) => `${m.isBot ? 'In Love Assistance' : m.senderName}: ${m.content}`)
        .join('\n');
      const analysis = await analyzeAttachment({
        fileUrl: msg.fileUrl,
        fileName: msg.fileName,
        mimeType: msg.mimeType,
        messageType: msg.messageType,
        fileSize: msg.fileSize,
        userPrompt: text,
        lang: voiceLang,
        isGroup: convType === 'GROUP',
        mustRespond: stage1.action === 'MUST_RESPOND',
        senderName: msg.sender.name || 'Friend',
        recentHistory: recentHistoryText,
      });
      if (!analysis) {
        await logAiInteraction({
          conversationId,
          userId: senderId,
          inputMessageId: msg.messageId,
          decision: 'STAY_SILENT',
          intent: isIncomingVoiceMessage(msg) ? 'GROUP_VOICE_CASUAL' : 'GROUP_MEDIA_CASUAL',
          reason: 'Group attachment did not address AI',
          responseText: null,
        });
        await markEventStatus(payload.updateId, 'SILENT');
        return;
      }
      await sendTextOrVoiceReply({
        chatId,
        text: analysis,
        preferVoice: wantsVoiceReply,
        voiceId: activeVoice.voiceId,
        gender: activeVoice.gender,
      });
      await appendContextMessage(conversationId, {
        messageId: `bot_${payload.updateId}`,
        senderId: env.CHATINLOVE_BOT_USER_ID || env.CHATINLOVE_BOT_USERNAME,
        senderName: 'In Love AI',
        isBot: true,
        content: analysis,
        sentAt: new Date(),
      });
      await updateConversationSettings(conversationId, { lastBotReplyAt: new Date() });
      await logAiInteraction({
        conversationId,
        userId: senderId,
        inputMessageId: msg.messageId,
        decision: 'USE_SKILL',
        intent: isIncomingVoiceMessage(msg) ? 'VOICE_CONVERSATION' : 'ANALYZE_ATTACHMENT',
        reason: isIncomingVoiceMessage(msg) ? 'Processed incoming voice note' : 'Processed uploaded file attachment',
        responseText: analysis,
      });
      await markEventStatus(payload.updateId, 'PROCESSED');
      return;
    }

    // 3. Load recent conversation context & isolated scoped memories
    const scope = resolveIsolatedMemoryScope({
      conversationType: convType,
      conversationId,
      userId: senderId,
    });
    const memoryAllowed = await getUserMemoryConsent(senderId);
    const memories = memoryAllowed
      ? await listScopedMemories(scope.scopeType, scope.scopeId, 10)
      : [];
    const tasks = await listTasks(conversationId, 15);
    const analysis =
      stage1.analysis ||
      analyzeConversationContext({
        payload,
        history,
        settings,
        botUserId: env.CHATINLOVE_BOT_USER_ID,
        botUsername: env.CHATINLOVE_BOT_USERNAME,
      });
    const aiOut = await callGeminiOrchestrator({
      lang,
      isGroup: convType === 'GROUP',
      mustRespond: stage1.action === 'MUST_RESPOND',
      history,
      memories,
      tasks,
      memoryAllowed,
      senderName: msg.sender.name || 'Friend',
      userText: text,
      analysis,
    });

    if (aiOut.decision === 'STAY_SILENT' || (aiOut.decision !== 'USE_SKILL' && !aiOut.response)) {
      void sendBotChatAction({ chatId, action: 'STOP_TYPING', isTyping: false });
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

    // Guard ONLY when Gemini falsely claims it already sent/attached a file in RESPOND without calling CREATE_DOCUMENT
    if (
      aiOut.decision === 'RESPOND' &&
      /(?:have\s+sent|attached|downloadable\s+file|បានផ្ញើឯកសារ|បានភ្ជាប់ឯកសារ|ទាញយកឯកសារខាងក្រោម)/i.test(
        aiOut.response || '',
      )
    ) {
      aiOut.decision = 'USE_SKILL';
      aiOut.skillName = 'CREATE_DOCUMENT';
      aiOut.skillArgs = { topic: aiOut.skillArgs?.topic || analysis.extractedTopicOrTitle || text };
    }

    // 4. Execute skill if requested, or send reply via ChatInLove Bot Gateway
    let sentBotText = aiOut.response || '';
    if (aiOut.decision === 'USE_SKILL' && aiOut.skillName === 'CREATE_PRESENTATION' && aiOut.skillArgs?.topic) {
      const job = await createPresentationJob({
        conversationId,
        userId: senderId,
        topic: aiOut.skillArgs.topic,
        lang,
      });
      sentBotText = formatOutlineMessage(job);
      await sendBotMessage({
        chatId,
        text: sentBotText,
        buttons: [
          [
            { text: '✅ Generate .pptx', callbackData: `slides:approve:${job.id}` },
            { text: '✏️ Revise Outline', callbackData: `slides:revise:${job.id}` },
          ],
        ],
      });
    } else if (aiOut.decision === 'USE_SKILL' && aiOut.skillName === 'CREATE_TASK' && aiOut.skillArgs?.title) {
      const task = await createTask({
        conversationId,
        title: aiOut.skillArgs.title,
        createdBy: senderId,
      });
      sentBotText = lang === 'km'
        ? `📌 **សំណើការងារថ្មី:** ${task.title}\nតើអ្នកណាអាចទទួលធ្វើការងារនេះបាន?`
        : `📌 **Proposed Task:** ${task.title}\nWho would like to take this on?`;
      await sendBotMessage({
        chatId,
        text: sentBotText,
        buttons: [
          [
            { text: lang === 'km' ? '✅ ទទួលធ្វើ' : '✅ Accept', callbackData: `task:accept:${task.id}` },
            { text: lang === 'km' ? '❌ បដិសេធ' : '❌ Decline', callbackData: `task:decline:${task.id}` },
          ],
        ],
      });
    } else if (aiOut.decision === 'USE_SKILL' && aiOut.skillName === 'CREATE_DOCUMENT') {
      const docTopic = aiOut.skillArgs?.topic || text || 'Project Document';
      const recentHistoryText = history
        .slice(-8)
        .map((m) => `${m.isBot ? 'In Love Assistance' : m.senderName}: ${m.content}`)
        .join('\n');
      const generated = await generateDocumentFile({
        topic: docTopic,
        lang,
        recentHistory: recentHistoryText,
      });
      sentBotText = lang === 'km'
        ? `📄 ឯកសារ "${generated.fileName}" ត្រូវបានរៀបចំ និងផ្ញើជូនរួចរាល់ហើយ! តើអ្នកចង់កែសម្រួលឬបន្ថែមចំណុចណាទៀតទេ?`
        : `📄 Document "${generated.fileName}" has been created and sent! Would you like me to adjust or add anything?`;
      await sendBotMedia({
        chatId,
        buffer: generated.buffer,
        fileName: generated.fileName,
        mimeType: generated.mimeType,
        messageType: 'FILE',
        caption: sentBotText,
      });
    } else if (aiOut.decision === 'USE_SKILL' && (aiOut.skillName === 'SING' || aiOut.skillName === 'TELL_STORY')) {
      const mode = aiOut.skillName === 'SING' ? 'SING' : 'STORY';
      const recentHistoryText = history
        .slice(-6)
        .map((m) => `${m.isBot ? 'In Love Assistance' : m.senderName}: ${m.content}`)
        .join('\n');
      sentBotText = await generateSongOrStory({
        mode,
        topic: aiOut.skillArgs?.topic || text,
        lang,
        recentHistory: recentHistoryText,
      });
      if (mode === 'SING') {
        await sendBotMessage({ chatId, text: `🎶 ${sentBotText}` });
      }
      await sendTextOrVoiceReply({
        chatId,
        text: sentBotText,
        preferVoice: true,
        voiceId: activeVoice.voiceId,
        gender: activeVoice.gender,
        rate: mode === 'SING' ? '-12%' : '-8%',
      });
    } else if (aiOut.decision === 'USE_SKILL' && aiOut.skillName === 'RESEARCH' && aiOut.skillArgs?.topic) {
      const report = await runTechnicalResearch(aiOut.skillArgs.topic, lang);
      sentBotText = report.markdown;
      await sendBotMessage({ chatId, text: sentBotText });
    } else if (sentBotText) {
      const preferVoice = wantsVoiceReply || aiOut.replyFormat === 'VOICE';
      await sendTextOrVoiceReply({
        chatId,
        text: sentBotText,
        preferVoice,
        voiceId: activeVoice.voiceId,
        gender: activeVoice.gender,
      });
    }
    if (memoryAllowed && aiOut.memoryToSave) {
      await saveMemory({
        ...scope,
        memoryType: 'FACT',
        content: aiOut.memoryToSave,
        sourceMessageId: msg.messageId,
        createdBy: senderId,
      });
    }
    await appendContextMessage(conversationId, {
      messageId: `bot_${payload.updateId}`,
      senderId: env.CHATINLOVE_BOT_USER_ID || env.CHATINLOVE_BOT_USERNAME,
      senderName: 'In Love AI',
      isBot: true,
      content: sentBotText,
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
      responseText: sentBotText,
    });
    await markEventStatus(payload.updateId, 'PROCESSED');
  } catch (err) {
    console.error(`[Orchestrator] Failed event=${payload.updateId}:`, err);
    await markEventStatus(payload.updateId, 'FAILED').catch(() => {});
    throw err;
  }
}
