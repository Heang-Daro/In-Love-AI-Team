import type { ChatInLoveWebhookPayload, ContextMessage, ConversationSettings } from '../types/webhook.js';

export type ConversationIntent =
  | 'QUESTION'
  | 'PROBLEM_SOLVING'
  | 'BRAINSTORMING'
  | 'SUMMARIZATION'
  | 'TASK_PLANNING'
  | 'PRESENTATION_REQUEST'
  | 'RESEARCH_REQUEST'
  | 'MEMORY_REQUEST'
  | 'SOCIAL_BANTER'
  | 'HUMAN_TO_HUMAN'
  | 'GENERAL_CHAT';

export type GroupNeed = 'NONE' | 'DIRECT_RESPONSE' | 'OFFER_HELP' | 'PREVENT_INTERRUPTION';

export type NaturalSkillHint =
  | 'CREATE_TASK'
  | 'CREATE_PRESENTATION'
  | 'CREATE_DOCUMENT'
  | 'SING'
  | 'TELL_STORY'
  | 'RESEARCH'
  | 'SUMMARIZE'
  | null;

export interface ConversationContextAnalysis {
  isGroup: boolean;
  participants: string[];
  isDirectMention: boolean;
  isReplyToBot: boolean;
  isReplyToOtherHuman: boolean;
  isRecentBotFollowUp: boolean;
  referencedMessage: ContextMessage | null;
  detectedIntent: ConversationIntent;
  groupNeed: GroupNeed;
  naturalSkillHint: NaturalSkillHint;
  extractedTopicOrTitle: string | null;
}

const SLIDE_NL_PATTERN =
  /(?:create|make|build|generate|prepare|បង្កើត|ធ្វើ|រៀបចំ)\s+(?:a\s+)?(?:ppt|pptx|powerpoint|slides?|presentation|ស្លាយ|បទបង្ហាញ)(?:\s+(?:about|on|for|អំពី|ពី)\s+(.+))?/i;

const DOC_NL_PATTERN =
  /(?:(?:create|make|write|generate|send|export|save|prepare)\s+(?:a\s+|an\s+|as\s+)?(?:doc|document|file|report|markdown|html|txt|csv|json)|(?:ធ្វើ|បង្កើត|ផ្ញើ|សរសេរ|រក្សាទុក)\s*(?:ជា\s*)?(?:ឯកសារ|ហ្វាល់|file|doc|document))(?:\s*(?:about|on|for|of|អំពី|ពី|:)?\s*(.+))?/i;

const SING_NL_PATTERN =
  /(?:ច្រៀង(?:បទ|ចម្រៀង)?|sing(?:\s+(?:a\s+)?song)?)(?:\s*(?:about|for|of|អំពី|ពី|បទ)?\s*(.+))?/i;

const STORY_NL_PATTERN =
  /(?:និទានរឿង|រៀបរាប់រឿង|និយាយរឿង|tell(?:\s+me)?\s+(?:a\s+)?(?:bedtime\s+)?story)(?:\s*(?:about|for|of|អំពី|ពី)?\s*(.+))?/i;

const TASK_NL_PATTERN =
  /(?:create|add|make|assign|track|បង្កើត|ដាក់|បន្ថែម)\s+(?:a\s+)?(?:task|todo|action item|ការងារ|ភារកិច្ច)(?:\s*(?::|to|for|អំពី|គឺ)?\s+(.+))?/i;

const RESEARCH_NL_PATTERN =
  /(?:research|analyze|compare|investigate|ស្រាវជ្រាវ|វិភាគ|ប្រៀបធៀប)\s+(?:about|on|អំពី|ពី)?\s*(.+)/i;

const SUMMARY_NL_PATTERN =
  /(?:summarize|recap|summary of|សង្ខេប)(?:\s+(?:this|the|our)?\s*(?:chat|conversation|discussion|ការពិភាក្សា|ការសន្ទនា))?/i;

const PROBLEM_PATTERN =
  /(?:error|bug|issue|fail(?:ed|ing)?|broken|crash|stuck|not working|problem|troubleshoot|បញ្ហា|អត់ដើរ|គាំង|ខូច|ដោះស្រាយ)/i;

const BRAINSTORM_PATTERN =
  /(?:ideas?|brainstorm|suggest|recommend|what should we|options?|គំនិត|យោបល់|ណែនាំ|គួរធ្វើម៉េច)/i;

const QUESTION_PATTERN =
  /(\?|how|what|why|when|where|who|which|can you|could you|please|explain|ជួយ|សួរ|យ៉ាងម៉េច|យ៉ាងណា|ហេតុអ្វី|តើ|អ្វី|ពន្យល់)/i;

const TRIVIAL_BANTER_PATTERN =
  /^(ok|okay|k|kk|haha|hehe|lol|lmao|yes|no|yep|nope|nice|cool|good|great|thanks|thank you|ty|gm|gn|bye|បាទ|ចាស|អូខេ|ហាហា|អរគុណ|ល្អ|សួស្តី|👍|❤️|😂|🙏|🔥|🎉)+[!.\s]*$/i;

const RESUME_BOUNDARY_PATTERN =
  /(?:\b(?:resume|cv|curriculum\s+vitae)\b|ប្រវត្តិរូបសង្ខេប|ប្រវត្តិរូប|ស៊ីវី)/i;

export function isResumeOrCvRequest(text: string): boolean {
  return RESUME_BOUNDARY_PATTERN.test((text || '').trim());
}

export function detectNaturalSkillHint(text: string): {
  hint: NaturalSkillHint;
  extractedTopicOrTitle: string | null;
} {
  const clean = text.trim();
  if (!clean || clean.startsWith('/') || RESUME_BOUNDARY_PATTERN.test(clean)) {
    return { hint: null, extractedTopicOrTitle: null };
  }

  const slideMatch = clean.match(SLIDE_NL_PATTERN);
  if (slideMatch) {
    return {
      hint: 'CREATE_PRESENTATION',
      extractedTopicOrTitle: slideMatch[1]?.trim() || clean,
    };
  }

  const docMatch = clean.match(DOC_NL_PATTERN);
  if (docMatch) {
    return {
      hint: 'CREATE_DOCUMENT',
      extractedTopicOrTitle: docMatch[1]?.trim() || clean,
    };
  }

  const singMatch = clean.match(SING_NL_PATTERN);
  if (singMatch) {
    return {
      hint: 'SING',
      extractedTopicOrTitle: singMatch[1]?.trim() || clean,
    };
  }

  const storyMatch = clean.match(STORY_NL_PATTERN);
  if (storyMatch) {
    return {
      hint: 'TELL_STORY',
      extractedTopicOrTitle: storyMatch[1]?.trim() || clean,
    };
  }

  const taskMatch = clean.match(TASK_NL_PATTERN);
  if (taskMatch) {
    return {
      hint: 'CREATE_TASK',
      extractedTopicOrTitle: taskMatch[1]?.trim() || clean,
    };
  }

  if (SUMMARY_NL_PATTERN.test(clean)) {
    return { hint: 'SUMMARIZE', extractedTopicOrTitle: null };
  }

  const researchMatch = clean.match(RESEARCH_NL_PATTERN);
  if (researchMatch && researchMatch[1]?.trim().length >= 3) {
    return {
      hint: 'RESEARCH',
      extractedTopicOrTitle: researchMatch[1].trim(),
    };
  }

  return { hint: null, extractedTopicOrTitle: null };
}

export function analyzeConversationContext(params: {
  payload: ChatInLoveWebhookPayload;
  history: ContextMessage[];
  settings: ConversationSettings;
  botUserId: string;
  botUsername: string;
  now?: Date;
}): ConversationContextAnalysis {
  const { payload, history, settings, botUserId, botUsername, now = new Date() } = params;
  const msg = payload.message;
  const text = (msg.text || '').trim();
  const isGroup = (msg.conversationType || settings.conversationType) === 'GROUP';

  const cleanUsername = botUsername.replace(/^@/, '').toLowerCase();
  const lowerText = text.toLowerCase();
  const isDirectMention =
    Boolean(
      cleanUsername &&
        (lowerText.includes(`@${cleanUsername}`) || lowerText.startsWith(cleanUsername)),
    ) || /\b(in\s*love\s*ai|inlove\s*ai)\b/i.test(text);

  const isReplyToBot = Boolean(botUserId && msg.replyToSenderId && msg.replyToSenderId === botUserId);
  const isReplyToOtherHuman = Boolean(
    msg.replyToSenderId && (!botUserId || msg.replyToSenderId !== botUserId),
  );

  const referencedMessage = msg.replyToMessageId
    ? history.find((m) => m.messageId === msg.replyToMessageId) || null
    : null;

  const participantSet = new Set<string>();
  for (const item of history) {
    if (!item.isBot && item.senderName) {
      participantSet.add(item.senderName);
    }
  }
  if (!msg.sender.isBot && msg.sender.name) {
    participantSet.add(msg.sender.name);
  }

  const lastBotMsg = [...history].reverse().find((m) => m.isBot);
  const lastBotTime = lastBotMsg?.sentAt || settings.lastBotReplyAt;
  const isRecentBotFollowUp = Boolean(
    lastBotTime &&
      now.getTime() - lastBotTime.getTime() <= 90_000 &&
      !isReplyToOtherHuman &&
      text.length > 0 &&
      !TRIVIAL_BANTER_PATTERN.test(text),
  );

  const { hint: naturalSkillHint, extractedTopicOrTitle } = detectNaturalSkillHint(text);

  let detectedIntent: ConversationIntent = 'GENERAL_CHAT';
  if (isGroup && isReplyToOtherHuman && !isDirectMention) {
    detectedIntent = 'HUMAN_TO_HUMAN';
  } else if (naturalSkillHint === 'CREATE_PRESENTATION') {
    detectedIntent = 'PRESENTATION_REQUEST';
  } else if (naturalSkillHint === 'CREATE_TASK') {
    detectedIntent = 'TASK_PLANNING';
  } else if (naturalSkillHint === 'SUMMARIZE') {
    detectedIntent = 'SUMMARIZATION';
  } else if (naturalSkillHint === 'RESEARCH') {
    detectedIntent = 'RESEARCH_REQUEST';
  } else if (TRIVIAL_BANTER_PATTERN.test(text)) {
    detectedIntent = 'SOCIAL_BANTER';
  } else if (PROBLEM_PATTERN.test(text)) {
    detectedIntent = 'PROBLEM_SOLVING';
  } else if (BRAINSTORM_PATTERN.test(text)) {
    detectedIntent = 'BRAINSTORMING';
  } else if (QUESTION_PATTERN.test(text)) {
    detectedIntent = 'QUESTION';
  }

  let groupNeed: GroupNeed = 'NONE';
  if (!isGroup || isDirectMention || isReplyToBot) {
    groupNeed = 'DIRECT_RESPONSE';
  } else if (detectedIntent === 'HUMAN_TO_HUMAN' || detectedIntent === 'SOCIAL_BANTER') {
    groupNeed = 'PREVENT_INTERRUPTION';
  } else if (
    detectedIntent === 'PROBLEM_SOLVING' ||
    detectedIntent === 'BRAINSTORMING' ||
    detectedIntent === 'QUESTION' ||
    detectedIntent === 'SUMMARIZATION' ||
    detectedIntent === 'TASK_PLANNING' ||
    detectedIntent === 'PRESENTATION_REQUEST' ||
    detectedIntent === 'RESEARCH_REQUEST' ||
    isRecentBotFollowUp
  ) {
    groupNeed = 'OFFER_HELP';
  }

  return {
    isGroup,
    participants: Array.from(participantSet),
    isDirectMention,
    isReplyToBot,
    isReplyToOtherHuman,
    isRecentBotFollowUp,
    referencedMessage,
    detectedIntent,
    groupNeed,
    naturalSkillHint,
    extractedTopicOrTitle,
  };
}
