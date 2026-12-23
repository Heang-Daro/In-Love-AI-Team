import { env } from '../config/env.js';
import { getLanguageInstruction, sanitizeThaiScript, type SupportedLang } from './languageDetector.js';

export type EntertainmentMode = 'SING' | 'STORY';

export async function generateSongOrStory(params: {
  mode: EntertainmentMode;
  topic?: string | null;
  lang: SupportedLang;
  recentHistory?: string;
}): Promise<string> {
  const cleanTopic = (params.topic || '').trim();

  if (env.GEMINI_API_KEY) {
    const modePrompt =
      params.mode === 'SING'
        ? 'Compose a short, gentle, rhythmic poetic serenade or sweet verse (about 6 to 10 short lines, separated by "..." for soft pauses) that sounds warm and expressive when recited slowly in a voice message. Keep each line concise and musical. Do NOT include section headers like [Verse] or [Chorus], do NOT include emojis, markdown, or URLs.'
        : 'Tell a vivid, warm, engaging short story (around 120 to 200 words) in natural spoken storytelling style. Include a gentle opening, an interesting moment, and a heartwarming ending or light question back to the listener. Do NOT include emojis, bullet points, markdown, or URLs.';

    const prompt = [
      'You are In Love Assistance entertaining your friends in ChatInLove with a spoken voice performance.',
      getLanguageInstruction(params.lang),
      modePrompt,
      params.recentHistory ? `Recent chat context:\n${params.recentHistory}` : '',
      cleanTopic ? `Requested theme/topic: ${cleanTopic}` : 'Pick a cheerful, relatable theme.',
    ]
      .filter(Boolean)
      .join('\n\n');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.85, maxOutputTokens: 900 },
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const raw = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
        const cleaned = params.lang === 'km' ? sanitizeThaiScript(raw) : raw;
        if (cleaned) {
          return cleaned;
        }
      }
    } catch {
      // Fall back to deterministic song/story below
    } finally {
      clearTimeout(timeout);
    }
  }

  if (params.mode === 'SING') {
    return params.lang === 'km'
      ? 'ពេលរសៀលខ្យល់បក់ត្រជាក់ចិត្ត មិត្តភក្តិជុំគ្នាសើចសប្បាយ, ទោះការងារហត់នឿយបន្តិចមែន តែមានគ្នាជួយគ្នាមិនបោះបង់ឡើយ, ញញឹមឡើងណាទាំងអស់គ្នា ថ្ងៃស្អែកភ្លឺថ្លាចាំយើងជានិច្ច។'
      : 'Soft evening breeze and friendly light, we work together through the night, step by step we find our way, brighter smiles for a brand new day.';
  }

  return params.lang === 'km'
    ? 'កាលពីព្រេងនាយ មានកូនចាបតូចមួយចង់រៀនហោះឆ្លងភ្នំខ្ពស់។ ថ្ងៃដំបូងវាភ័យខ្លាចខ្យល់បក់ខ្លាំង ប៉ុន្តែមិត្តភក្តិសត្វព្រៃបានលើកទឹកចិត្តថា កុំមើលទៅចម្ងាយឆ្ងាយពេក ចូរហោះមួយជំហានម្តងៗ។ ទីបំផុតកូនចាបក៏ឆ្លងភ្នំបានសម្រេច និងដឹងថាភាពក្លាហានកើតចេញពីការចាប់ផ្តើម។ តើអ្នកចូលចិត្តរឿងបែបលើកទឹកចិត្ត ឬរឿងកំប្លែងជាង?'
    : 'Once upon a time, a little sparrow dreamed of flying across a tall mountain. At first the wind seemed too strong, until a wise friend reminded it to focus on just one wingbeat at a time. By sunset, the sparrow reached the other side and learned that courage begins with the very first try. Would you like another story?';
}
