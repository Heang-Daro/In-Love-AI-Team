export type SupportedLang = 'km' | 'en';

export function detectLanguage(text: string): SupportedLang {
  const input = text || '';
  if (/[\u1780-\u17FF]/.test(input)) {
    return 'km';
  }
  if (/[A-Za-z]/.test(input)) {
    return 'en';
  }
  return 'km';
}

const EXPLICIT_ENGLISH_REQUEST_PATTERN =
  /(?:speak|reply|answer|write|talk|respond)\s+(?:in\s+)?english|english\s+please|និយាយ(?:ជា)?(?:ភាសា)?អង់គ្លេស|ឆ្លើយ(?:ជា)?(?:ភាសា)?អង់គ្លេស/i;

/**
 * Keep Khmer as the consistent conversation language whenever the user or recent
 * group/private thread uses Khmer (even if a user types short/mixed English like "ok").
 */
export function resolveConversationLanguage(
  text: string,
  history: Array<{ content: string }> = [],
): SupportedLang {
  const input = (text || '').trim();
  if (EXPLICIT_ENGLISH_REQUEST_PATTERN.test(input)) {
    return 'en';
  }
  if (/[\u1780-\u17FF]/.test(input)) {
    return 'km';
  }
  if (history.some((m) => /[\u1780-\u17FF]/.test(m.content || ''))) {
    return 'km';
  }
  // Short or casual English messages (e.g. "ok", "hi", "test", "In love??") default to Khmer.
  if (input.length < 40 && !input.includes(' ')) {
    return 'km';
  }
  const wordCount = input.split(/\s+/).filter(Boolean).length;
  if (wordCount <= 4) {
    return 'km';
  }
  return detectLanguage(input);
}

export function containsThaiScript(text: string): boolean {
  return /[\u0E00-\u0E7F]/.test(text || '');
}

export function sanitizeThaiScript(text: string): string {
  return (text || '')
    .replace(/[\u0E00-\u0E7F]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function getLanguageInstruction(lang: SupportedLang): string {
  if (lang === 'km') {
    return (
      'STRICT LANGUAGE RULE: Write your response in natural, well-spelled Khmer (ភាសាខ្មែរត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ). ' +
      'Avoid broken Khmer typos (e.g., never write "អូំ", "អីឱ្យ", "ចាស់", "ហ៎ា") and NEVER write "បាទ/ចាស" with a slash—use natural phrasing or pick one ("បាទ" or "ចាស") consistently. ' +
      'Keep a friendly, respectful teammate tone—NEVER use romantic or overly intimate nicknames like "បងសម្លាញ់" or "សម្លាញ់" even if older chat history used them. ' +
      'Friendly casual English words (like "friend", "ok", "team") or technical terms/@usernames are fine when natural, ' +
      'and do not repeat the user\'s name multiple times in one message. ' +
      'NEVER output Thai, Lao, Vietnamese, or Chinese characters.'
    );
  }
  return (
    'STRICT LANGUAGE RULE: Write your response ONLY in natural English. ' +
    'NEVER mix Thai, Khmer, or unrelated scripts into an English reply.'
  );
}
