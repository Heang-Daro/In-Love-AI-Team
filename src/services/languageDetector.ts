export type SupportedLang = 'km' | 'en';

export function detectLanguage(text: string): SupportedLang {
  if (/[\u1780-\u17FF]/.test(text || '')) {
    return 'km';
  }
  return 'en';
}

export function getLanguageInstruction(lang: SupportedLang): string {
  if (lang === 'km') {
    return (
      'STRICT LANGUAGE RULE: Write your response ONLY in Khmer (ភាសាខ្មែរ). ' +
      'Common English technical terms (e.g., API, Backend, UI, PDF, Bug, Task) are allowed when natural. ' +
      'NEVER output Thai, Lao, Vietnamese, or Chinese characters.'
    );
  }
  return (
    'STRICT LANGUAGE RULE: Write your response ONLY in natural English. ' +
    'NEVER mix Thai, Khmer, or unrelated scripts into an English reply.'
  );
}
