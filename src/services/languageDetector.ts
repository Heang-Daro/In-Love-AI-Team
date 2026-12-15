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
      'STRICT LANGUAGE RULE: Write your response ONLY in standard, well-spelled, natural Khmer (ភាសាខ្មែរត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ). ' +
      'Avoid broken or misspelled slang (e.g., never write "អូំ", "អីឱ្យ", or awkward mixes like "វិញណា friend!"). ' +
      'Only keep necessary English technical terms or @usernames (e.g., API, UI, PDF, @resume_builder_bot). ' +
      'Do not repeat the user\'s name multiple times in one message. ' +
      'NEVER output Thai, Lao, Vietnamese, or Chinese characters.'
    );
  }
  return (
    'STRICT LANGUAGE RULE: Write your response ONLY in natural English. ' +
    'NEVER mix Thai, Khmer, or unrelated scripts into an English reply.'
  );
}
