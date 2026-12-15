import { env } from '../config/env.js';
import type { SupportedLang } from './languageDetector.js';

export interface ResearchReport {
  topic: string;
  lang: SupportedLang;
  markdown: string;
}

function buildFallbackResearchReport(topic: string, lang: SupportedLang): ResearchReport {
  const cleanTopic = topic.trim() || (lang === 'km' ? 'ប្រធានបទបច្ចេកទេស' : 'Technical Topic');
  if (lang === 'km') {
    return {
      topic: cleanTopic,
      lang,
      markdown:
        `🔎 **ការវិភាគ និងស្រាវជ្រាវ៖ ${cleanTopic}**\n\n` +
        `**១. ទិដ្ឋភាពទូទៅ**\n• កំណត់គោលដៅ និងតម្រូវការស្នូលឱ្យច្បាស់មុនពេលជ្រើសរើសបច្ចេកវិទ្យា ឬដំណោះស្រាយ។\n\n` +
        `**២. ការប្រៀបធៀបជម្រើស**\n• **ជម្រើស A (រហ័ស / MVP):** ចំណាយពេលតិច ងាយស្រួលសាកល្បង ប៉ុន្តែអាចត្រូវកែសម្រួលពេល Scale។\n• **ជម្រើស B (ស្ថាបត្យកម្មរឹងមាំ):** ត្រូវការពេលរៀបចំច្រើនជាងបន្តិច ប៉ុន្តែមានសុវត្ថិភាព និងស្ថេរភាពរយៈពេលវែង។\n\n` +
        `**៣. ហានិភ័យ និងវិធីការពារ**\n• ពិនិត្យដែនកំណត់ Performance, Security និងការចំណាយជាមុន។\n\n` +
        `**៤. ជំហានអនុវត្តណែនាំ**\n1. សាកល្បង Proof of Concept តូចមួយ\n2. វាស់វែងលទ្ធផលជាក់ស្តែង\n3. បញ្ចេញប្រើប្រាស់ជាដំណាក់កាល។`,
    };
  }

  return {
    topic: cleanTopic,
    lang,
    markdown:
      `🔎 **Research & Technical Analysis: ${cleanTopic}**\n\n` +
      `**1. Overview**\n• Clarify core requirements, constraints, and measurable success metrics before committing to an approach.\n\n` +
      `**2. Solution Comparison**\n• **Option A (Fast MVP):** Lower initial effort and faster validation, with potential refactoring later.\n• **Option B (Scalable Architecture):** Higher upfront setup, better long-term maintainability and resilience.\n\n` +
      `**3. Risks & Mitigations**\n• Validate performance bottlenecks, security boundaries, and operational costs early.\n\n` +
      `**4. Recommended Next Steps**\n1. Build a minimal prototype\n2. Benchmark against key requirements\n3. Roll out incrementally with monitoring.`,
  };
}

export async function runTechnicalResearch(
  topic: string,
  lang: SupportedLang,
  contextSummary?: string,
): Promise<ResearchReport> {
  const cleanTopic = topic.trim();
  if (!env.GEMINI_API_KEY) {
    return buildFallbackResearchReport(cleanTopic, lang);
  }

  const systemInstruction = [
    'You are the Senior Research & Problem-Solving Analyst for In Love AI Team.',
    `Write a clear, practical technical analysis in ${lang === 'km' ? 'Khmer (natural Khmer; technical terms may stay in English)' : 'English'}.`,
    'Structure the response cleanly with:',
    '1. Overview / Problem Framing',
    '2. Options Comparison (Pros & Cons)',
    '3. Key Risks & Mitigations',
    '4. Recommended Implementation Steps',
    'Keep it concise, actionable, and easy to read inside a chat message.',
  ].join('\n');

  const userPrompt = contextSummary
    ? `Topic: ${cleanTopic}\n\nConversation context:\n${contextSummary}`
    : `Topic: ${cleanTopic}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.35,
          maxOutputTokens: 1400,
        },
      }),
    });

    if (!res.ok) {
      return buildFallbackResearchReport(cleanTopic, lang);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) {
      return buildFallbackResearchReport(cleanTopic, lang);
    }

    return {
      topic: cleanTopic,
      lang,
      markdown: text,
    };
  } catch {
    return buildFallbackResearchReport(cleanTopic, lang);
  } finally {
    clearTimeout(timeout);
  }
}
