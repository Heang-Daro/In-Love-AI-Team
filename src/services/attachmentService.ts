import { env } from '../config/env.js';
import { getLanguageInstruction, sanitizeThaiScript, type SupportedLang } from './languageDetector.js';

const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // 15 MB

const SUPPORTED_EXACT_MIMES = new Set([
  'application/pdf',
  'application/json',
  'application/xml',
  'text/plain',
  'text/markdown',
  'text/csv',
]);

export interface AttachmentValidationResult {
  valid: boolean;
  reason?: string;
  normalizedMime?: string;
}

export function isSupportedAttachmentMime(
  mimeType?: string | null,
  fileName?: string | null,
  messageType?: string | null,
): AttachmentValidationResult {
  const rawMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  const normalizedType = (messageType || '').trim().toUpperCase();
  const isVoiceType = normalizedType === 'VOICE';
  const isImageType = normalizedType === 'IMAGE';

  if (
    rawMime.startsWith('image/') ||
    rawMime.startsWith('audio/') ||
    rawMime.startsWith('text/') ||
    SUPPORTED_EXACT_MIMES.has(rawMime)
  ) {
    return { valid: true, normalizedMime: rawMime };
  }

  const ext = (fileName || '').split('.').pop()?.toLowerCase() || '';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
    return { valid: true, normalizedMime: `image/${ext === 'jpg' ? 'jpeg' : ext}` };
  }
  if (['ogg', 'oga', 'mp3', 'm4a', 'wav', 'webm', 'aac', 'flac'].includes(ext)) {
    const audioMimeMap: Record<string, string> = {
      ogg: 'audio/ogg',
      oga: 'audio/ogg',
      mp3: 'audio/mpeg',
      m4a: 'audio/mp4',
      wav: 'audio/wav',
      webm: 'audio/webm',
      aac: 'audio/aac',
      flac: 'audio/flac',
    };
    return { valid: true, normalizedMime: audioMimeMap[ext] || 'audio/ogg' };
  }
  if (isVoiceType) {
    return {
      valid: true,
      normalizedMime: rawMime === 'video/webm' ? 'audio/webm' : 'audio/webm',
    };
  }
  if (isImageType) {
    return {
      valid: true,
      normalizedMime: rawMime.startsWith('image/') ? rawMime : 'image/jpeg',
    };
  }
  if (ext === 'pdf') {
    return { valid: true, normalizedMime: 'application/pdf' };
  }
  if (['txt', 'md', 'csv', 'json', 'log'].includes(ext)) {
    return { valid: true, normalizedMime: ext === 'json' ? 'application/json' : 'text/plain' };
  }

  return {
    valid: false,
    reason: rawMime ? `Unsupported MIME type: ${rawMime}` : 'Unsupported attachment type',
  };
}

export function resolveAttachmentUrl(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) {
    return `${env.CHATINLOVE_API_BASE_URL.replace(/\/$/, '')}${trimmed}`;
  }
  return trimmed;
}

export function isSafeAttachmentUrl(rawUrl?: string | null): boolean {
  const resolved = resolveAttachmentUrl(rawUrl);
  if (!resolved) return false;
  try {
    const parsed = new URL(resolved);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('169.254.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function analyzeAttachment(params: {
  fileUrl: string;
  fileName?: string | null;
  mimeType?: string | null;
  messageType?: string | null;
  fileSize?: number | null;
  userPrompt?: string | null;
  lang: SupportedLang;
  isGroup?: boolean;
  mustRespond?: boolean;
  senderName?: string | null;
  recentHistory?: string | null;
}): Promise<string | null> {
  const resolvedUrl = resolveAttachmentUrl(params.fileUrl);
  if (!resolvedUrl || !isSafeAttachmentUrl(resolvedUrl)) {
    return params.lang === 'km'
      ? '⚠️ មិនអាចចូលមើលតំណភ្ជាប់ឯកសារនេះបានទេ (URL មិនត្រឹមត្រូវ ឬមិនមានសុវត្ថិភាព)។'
      : '⚠️ Cannot access this attachment URL (invalid or unsafe URL).';
  }

  if (typeof params.fileSize === 'number' && params.fileSize > MAX_ATTACHMENT_BYTES) {
    return params.lang === 'km'
      ? '⚠️ ឯកសារនេះធំពេក (លើសពី 15 MB)។ សូមផ្ញើឯកសារដែលមានទំហំតូចជាងនេះ។'
      : '⚠️ This file is too large (over 15 MB). Please send a smaller file.';
  }

  const mimeCheck = isSupportedAttachmentMime(params.mimeType, params.fileName, params.messageType);
  if (!mimeCheck.valid || !mimeCheck.normalizedMime) {
    return params.lang === 'km'
      ? '📄 ខ្ញុំអាចវិភាគរូបភាព (PNG/JPG/WEBP), សារសំឡេង (Voice), PDF, និងឯកសារអក្សរ (TXT/MD/CSV/JSON) បាន។'
      : '📄 I currently support analyzing images (PNG/JPG/WEBP), voice notes, PDFs, and text files (TXT/MD/CSV/JSON).';
  }

  if (!env.GEMINI_API_KEY) {
    return params.lang === 'km'
      ? `📎 បានទទួលឯកសារ **${params.fileName || 'attachment'}** (${mimeCheck.normalizedMime}) ប៉ុន្តែ GEMINI_API_KEY មិនទាន់បានកំណត់នៅលើ Server ទេ។`
      : `📎 Received **${params.fileName || 'attachment'}** (${mimeCheck.normalizedMime}), but GEMINI_API_KEY is not configured.`;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    const fetchHeaders: Record<string, string> = {};
    if (env.CHATINLOVE_BOT_TOKEN && env.CHATINLOVE_API_BASE_URL) {
      try {
        const targetOrigin = new URL(resolvedUrl).origin;
        const apiOrigin = new URL(env.CHATINLOVE_API_BASE_URL).origin;
        if (targetOrigin === apiOrigin) {
          fetchHeaders['X-Bot-Token'] = env.CHATINLOVE_BOT_TOKEN;
        }
      } catch {
        // Ignore URL parsing issues; fetch without bot header
      }
    }

    const fileRes = await fetch(resolvedUrl, {
      signal: controller.signal,
      headers: fetchHeaders,
    });
    if (!fileRes.ok) {
      throw new Error(`Attachment download failed (${fileRes.status})`);
    }
    const arrayBuf = await fileRes.arrayBuffer();
    if (arrayBuf.byteLength > MAX_ATTACHMENT_BYTES) {
      return params.lang === 'km'
        ? '⚠️ ឯកសារនេះមានទំហំលើសពី 15 MB។'
        : '⚠️ Attachment exceeds the 15 MB limit.';
    }

    const buffer = Buffer.from(arrayBuf);
    const responseMime = (fileRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const mime =
      responseMime &&
      responseMime !== 'application/octet-stream' &&
      (responseMime.startsWith('image/') ||
        responseMime.startsWith('audio/') ||
        responseMime === 'application/pdf')
        ? responseMime
        : mimeCheck.normalizedMime;
    const isText = mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml';

    const isAudio = mime.startsWith('audio/');
    const isImage = mime.startsWith('image/');
    const langRule = getLanguageInstruction(params.lang);
    const groupAdaptiveRule =
      params.isGroup && !params.mustRespond
        ? ' This was sent in a GROUP chat. If the speaker asks a question, requests help, shows a screenshot for review/troubleshooting, or addresses you ("In Love", "AI", "Assistant", "ជួយ", "សួរ"), reply helpfully in THAT SAME LANGUAGE. Only return [SILENT] if it is purely casual banter between two other humans.'
        : '';

    let instruction: string;
    if (isAudio) {
      instruction = `You are In Love Assistance. Listen carefully to this voice message. Detect the language the user is speaking (such as Khmer or English) and reply naturally, concisely, and helpfully in THAT SAME LANGUAGE. ${langRule}${groupAdaptiveRule}`;
    } else if (isImage) {
      instruction =
        `You are In Love Assistance, a helpful teammate in ChatInLove (speak in first person as In Love Assistance, never refer to yourself in third person as "Bot" or "AI"). ` +
        `Examine the image or screenshot carefully and honestly. ` +
        `CRITICAL GROUNDING RULE: Report ONLY what is actually visible in the image. If this is a chat screenshot where someone asks for something (like a plan, file, or answer) and a message claims "Here is the plan/file..." WITHOUT actually showing or attaching the plan/content in the screenshot, explicitly point out that the plan/content was NOT actually sent or visible in that message—do NOT pretend it was delivered or invent missing details. ` +
        `Avoid raw Markdown asterisks (* or **); use clean plain text or simple dashes/emojis. ` +
        `Keep the tone warm and human-like, and if helpful, end with a short natural follow-up question. ` +
        `${langRule}${groupAdaptiveRule}`;
    } else {
      instruction =
        `You are In Love Assistance. ` +
        (params.lang === 'km'
          ? 'វិភាគឯកសារនេះ ហើយឆ្លើយតបជាភាសាខ្មែរ (អាចប្រើពាក្យបច្ចេកទេសជាភាសាអង់គ្លេសបាន)។ សង្ខេបចំណុចសំខាន់ៗឱ្យច្បាស់លាស់ ដោយមិនប្រើ * ឬ ** រញ៉េរញ៉ៃទេ។'
          : 'Analyze this document and respond clearly in English with key takeaways and helpful insights.') +
        ` ${langRule}${groupAdaptiveRule}`;
    }

    const contextBlock = params.recentHistory?.trim()
      ? `\n\nRecent conversation context:\n${params.recentHistory.trim()}`
      : '';
    const senderInfo = params.senderName?.trim() ? `\nSender: ${params.senderName.trim()}` : '';
    const promptText = params.userPrompt?.trim()
      ? `${instruction}${senderInfo}${contextBlock}\n\nUser caption/question: ${params.userPrompt.trim()}`
      : `${instruction}${senderInfo}${contextBlock}`;

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = isText
      ? [{ text: `${promptText}\n\nFile (${params.fileName || 'document'}):\n${buffer.toString('utf8').slice(0, 60_000)}` }]
      : [
          { text: promptText },
          {
            inlineData: {
              mimeType: mime,
              data: buffer.toString('base64'),
            },
          },
        ];

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const aiRes = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.35,
          maxOutputTokens: 1200,
        },
      }),
    });

    if (!aiRes.ok) {
      const errText = await aiRes.text().catch(() => '');
      throw new Error(`Gemini attachment analysis failed (${aiRes.status}): ${errText.slice(0, 160)}`);
    }

    const data = (await aiRes.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawReply = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    const reply = rawReply && params.lang === 'km' ? sanitizeThaiScript(rawReply) : rawReply;
    if (reply === '[SILENT]' && params.isGroup && !params.mustRespond) {
      return null;
    }
    return (
      reply ||
      (params.lang === 'km'
        ? '📎 បានអានឯកសាររួចរាល់ ប៉ុន្តែមិនមានខ្លឹមសារគ្រប់គ្រាន់សម្រាប់សង្ខេបទេ។'
        : '📎 File processed, but no extractable summary was returned.')
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return params.lang === 'km'
      ? `❌ មិនអាចវិភាគឯកសារបានទេ៖ ${msg}`
      : `❌ Could not process attachment: ${msg}`;
  } finally {
    clearTimeout(timeout);
  }
}
