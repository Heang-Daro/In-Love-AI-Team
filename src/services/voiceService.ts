import { env } from '../config/env.js';
import type { ChatInLoveWebhookPayload } from '../types/webhook.js';
import type { SupportedLang } from './languageDetector.js';

export type VoiceGender = 'female' | 'male';

export interface SynthesizedAudio {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
}

const voiceGenderByScope = new Map<string, VoiceGender>();
const alwaysVoiceByScope = new Map<string, boolean>();

const VOICE_REQUEST_PATTERN =
  /(?:reply\s+(?:with|in)\s+voice|send\s+(?:a\s+)?voice|speak\s+(?:to\s+me|with\s+voice)|read\s+(?:this\s+)?aloud|talk\s+to\s+me|voice\s+note|ឆ្លើយជា(?:សំឡេង|សម្លេង)|និយាយជា(?:សំឡេង|សម្លេង)|និយាយ(?:មក|ឱ្យស្ដាប់|ឱ្យស្តាប់|ស្តាប់|ស្ដាប់)|អាន(?:ឱ្យស្តាប់|ឱ្យស្ដាប់)|ផ្ញើ(?:សំឡេង|សម្លេង)|សារ(?:សំឡេង|សម្លេង)|(?:សំឡេង|សម្លេង)(?:ប្រុស|ស្រី)|(?:ស្តាប់|ស្ដាប់)(?:សំឡេង|សម្លេង)|ចង់ឮ(?:សំឡេង|សម្លេង)|voice\s*(?:ប្រុស|ស្រី)|male\s+voice|female\s+voice)/i;

const MALE_VOICE_HINT = /(?:(?:សំឡេង|សម្លេង)\s*ប្រុស|voice\s*ប្រុស|^\s*ប្រុស\s*$|\b(?:male|man|boy)\b)/i;
const FEMALE_VOICE_HINT = /(?:(?:សំឡេង|សម្លេង)\s*ស្រី|voice\s*ស្រី|^\s*ស្រី\s*$|\b(?:female|woman|girl)\b)/i;

export function setVoiceGender(scopeId: string, gender: VoiceGender): void {
  voiceGenderByScope.set(scopeId, gender);
}

export function getVoiceGender(scopeId: string): VoiceGender {
  return voiceGenderByScope.get(scopeId) || env.GEMINI_TTS_DEFAULT_GENDER;
}

export function setAlwaysVoiceMode(scopeId: string, enabled: boolean): void {
  alwaysVoiceByScope.set(scopeId, enabled);
}

export function isAlwaysVoiceMode(scopeId: string): boolean {
  return alwaysVoiceByScope.get(scopeId) === true;
}

export function detectRequestedVoiceGender(text?: string | null): VoiceGender | null {
  const clean = (text || '').trim();
  if (!clean) return null;
  if (MALE_VOICE_HINT.test(clean)) return 'male';
  if (FEMALE_VOICE_HINT.test(clean)) return 'female';
  return null;
}

export function resolveEdgeTtsVoice(gender: VoiceGender, lang: SupportedLang = 'km'): string {
  if (lang === 'en') {
    return gender === 'male' ? 'en-US-GuyNeural' : 'en-US-AriaNeural';
  }
  return gender === 'male' ? 'km-KH-PisethNeural' : 'km-KH-SreymomNeural';
}

export function resolveTtsVoice(scopeId: string, text?: string | null): {
  gender: VoiceGender;
  voiceId: string;
} {
  const requested = detectRequestedVoiceGender(text);
  const gender = requested || getVoiceGender(scopeId);
  const voiceId = gender === 'male' ? env.GEMINI_TTS_VOICE_MALE : env.GEMINI_TTS_VOICE_FEMALE;
  return { gender, voiceId };
}

export function isIncomingVoiceMessage(msg: ChatInLoveWebhookPayload['message']): boolean {
  const type = (msg.messageType || '').trim().toUpperCase();
  const mime = (msg.mimeType || '').trim().toLowerCase();
  const fileName = (msg.fileName || '').trim().toLowerCase();
  return (
    type === 'VOICE' ||
    mime.startsWith('audio/') ||
    /\.(ogg|oga|mp3|m4a|wav|webm|aac)$/i.test(fileName)
  );
}

export function shouldReplyWithVoice(
  msg: ChatInLoveWebhookPayload['message'],
  text: string,
): boolean {
  if (isIncomingVoiceMessage(msg)) {
    return true;
  }
  return VOICE_REQUEST_PATTERN.test(text);
}

/**
 * Generates spoken WAV audio from text using Gemini 3.8 TTS (`gemini-3.8-flash-tts`)
 * via the Interactions API (`POST /v1beta/interactions`).
 * Supports prebuilt voices (`Kore` female, `Puck` male) and custom replicated `voice_...` IDs.
 * Returns null gracefully if `GEMINI_API_KEY` is missing or TTS fails.
 */
export async function synthesizeSpeechWav(
  text: string,
  options?: { voice?: string; style?: string },
): Promise<Buffer | null> {
  const cleanText = text
    .replace(/[*_`#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 900);
  if (!cleanText || !env.GEMINI_API_KEY) {
    return null;
  }

  const ttsModels = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
  for (const model of ttsModels) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);
    try {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': env.GEMINI_API_KEY,
        },
        body: JSON.stringify({
          model,
          input: [
            {
              type: 'user_input',
              content: [
                {
                  type: 'text',
                  text: cleanText,
                  annotations: [
                    {
                      type: 'speech_metadata',
                      style: options?.style || 'warm, clear, and friendly',
                    },
                  ],
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [{ voice: options?.voice || env.GEMINI_TTS_VOICE_FEMALE }],
          },
        }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.warn(`[VoiceService] ${model} failed (${res.status}): ${errText.slice(0, 200)}`);
        if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
          continue;
        }
        return null;
      }

      const data = (await res.json()) as {
        output_audio?: { data?: string };
        steps?: Array<{
          type?: string;
          content?: Array<{ type?: string; data?: string }>;
        }>;
      };

      let base64Audio = data.output_audio?.data;
      if (!base64Audio && Array.isArray(data.steps)) {
        for (let i = data.steps.length - 1; i >= 0; i -= 1) {
          const step = data.steps[i];
          if (step.type === 'model_output' && Array.isArray(step.content)) {
            const audioBlock = step.content.find((c) => c.type === 'audio' && c.data);
            if (audioBlock?.data) {
              base64Audio = audioBlock.data;
              break;
            }
          }
        }
      }

      if (base64Audio) {
        return Buffer.from(base64Audio, 'base64');
      }
    } catch {
      // try next fallback model
    } finally {
      clearTimeout(timeout);
    }
  }
  return null;
}

export function prepareSpokenText(rawText: string): string {
  return rawText
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\/voice(?:\s+(?:male\|female|male|female|on|off|auto|ប្រុស|ស្រី))?/gi, '')
    .replace(/\/(?:doc|file|slides|task|tasks|summary|research|help|start|memory|memories)\b/gi, '')
    .replace(/@resume_builder_bot/gi, 'Resume Builder Bot')
    .replace(/@in_love_assistance_bot/gi, 'In Love Assistance')
    .replace(/@([a-zA-Z0-9_]+)/g, '$1')
    .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '')
    .replace(/[*_`#()[\]|]/g, '')
    .replace(/\s*\n+\s*/g, ', ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 2500);
}

/**
 * Synthesizes speech using `In-Love-TTS-Service` (`TTS_SERVICE_URL`) first when configured,
 * returning MP3 (`audio/mpeg`), and falls back to Gemini 3.8 TTS WAV if needed.
 */
export async function synthesizeSpeechAudio(
  text: string,
  options?: { gender?: VoiceGender; voice?: string; lang?: SupportedLang; style?: string; rate?: string },
): Promise<SynthesizedAudio | null> {
  const cleanText = prepareSpokenText(text);
  if (!cleanText) {
    return null;
  }

  const baseUrl = env.TTS_SERVICE_URL.trim().replace(/\/$/, '');
  if (baseUrl) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);
    try {
      const activeGender = options?.gender || env.GEMINI_TTS_DEFAULT_GENDER;
      const activeLang = options?.lang || 'km';
      const edgeVoice = resolveEdgeTtsVoice(activeGender, activeLang);
      const voiceProfile = activeGender === 'male' && activeLang === 'km' ? 'heang_daro' : undefined;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (env.TTS_SERVICE_API_KEY.trim()) {
        headers['X-API-Key'] = env.TTS_SERVICE_API_KEY.trim();
      }
      const res = await fetch(`${baseUrl}/api/tts`, {
        method: 'POST',
        signal: controller.signal,
        headers,
        body: JSON.stringify({
          text: cleanText,
          voice: edgeVoice,
          rate: options?.rate || '+0%',
          pitch: '+0Hz',
          ...(voiceProfile ? { voice_profile: voiceProfile } : {}),
        }),
      });

      if (res.ok) {
        const arrBuf = await res.arrayBuffer();
        if (arrBuf.byteLength > 0) {
          return {
            buffer: Buffer.from(arrBuf),
            mimeType: 'audio/mpeg',
            fileName: 'voice-reply.mp3',
          };
        }
      } else {
        const errText = await res.text().catch(() => '');
        console.warn(`[VoiceService] TTS microservice failed (${res.status}): ${errText.slice(0, 200)}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[VoiceService] TTS microservice error: ${msg}`);
    } finally {
      clearTimeout(timeout);
    }
  }

  const wavBuffer = await synthesizeSpeechWav(cleanText, {
    voice: options?.voice,
    style: options?.style,
  });
  if (!wavBuffer) {
    return null;
  }
  return {
    buffer: wavBuffer,
    mimeType: 'audio/wav',
    fileName: 'voice-reply.wav',
  };
}
