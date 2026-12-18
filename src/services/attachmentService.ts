import JSZip from 'jszip';
import { env } from '../config/env.js';
import { getLanguageInstruction, sanitizeThaiScript, type SupportedLang } from './languageDetector.js';

const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // 15 MB

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const SUPPORTED_EXACT_MIMES = new Set([
  'application/pdf',
  'application/json',
  'application/xml',
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/html',
  DOCX_MIME,
  PPTX_MIME,
  XLSX_MIME,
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
  if (ext === 'docx') {
    return { valid: true, normalizedMime: DOCX_MIME };
  }
  if (ext === 'pptx') {
    return { valid: true, normalizedMime: PPTX_MIME };
  }
  if (ext === 'xlsx') {
    return { valid: true, normalizedMime: XLSX_MIME };
  }
  if (['txt', 'md', 'csv', 'json', 'log', 'html', 'htm', 'xml'].includes(ext)) {
    return {
      valid: true,
      normalizedMime: ext === 'json' ? 'application/json' : ext === 'html' || ext === 'htm' ? 'text/html' : 'text/plain',
    };
  }
  if (normalizedType === 'FILE' && (!rawMime || rawMime === 'application/octet-stream')) {
    return { valid: true, normalizedMime: 'application/octet-stream' };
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
      ? '📄 ខ្ញុំអាចវិភាគរូបភាព (PNG/JPG/WEBP), សារសំឡេង (Voice), PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx), និងឯកសារអក្សរ (TXT/MD/CSV/JSON) បាន។'
      : '📄 I support analyzing images (PNG/JPG/WEBP), voice notes, PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx), and text files (TXT/MD/CSV/JSON).';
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
    if (env.CHATINLOVE_BOT_TOKEN) {
      let attachBotToken = resolvedUrl.includes('/api/media/files/');
      if (!attachBotToken && env.CHATINLOVE_API_BASE_URL) {
        try {
          attachBotToken = new URL(resolvedUrl).origin === new URL(env.CHATINLOVE_API_BASE_URL).origin;
        } catch {
          // Ignore URL parsing issues
        }
      }
      if (attachBotToken) {
        fetchHeaders['X-Bot-Token'] = env.CHATINLOVE_BOT_TOKEN;
      }
    }

    const fileRes = await fetch(resolvedUrl, {
      signal: controller.signal,
      headers: fetchHeaders,
    });
    if (!fileRes.ok) {
      const errBody = await fileRes.text().catch(() => '');
      throw new Error(`Attachment download failed (${fileRes.status})${errBody ? ': ' + errBody.slice(0, 120) : ''}`);
    }
    const arrayBuf = await fileRes.arrayBuffer();
    if (arrayBuf.byteLength > MAX_ATTACHMENT_BYTES) {
      return params.lang === 'km'
        ? '⚠️ ឯកសារនេះមានទំហំលើសពី 15 MB។'
        : '⚠️ Attachment exceeds the 15 MB limit.';
    }

    const buffer = Buffer.from(arrayBuf);
    const responseMime = (fileRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    let mime =
      responseMime &&
      responseMime !== 'application/octet-stream' &&
      (responseMime.startsWith('image/') ||
        responseMime.startsWith('audio/') ||
        SUPPORTED_EXACT_MIMES.has(responseMime))
        ? responseMime
        : mimeCheck.normalizedMime;

    // Magic-byte sniffing when generic octet-stream was sent
    if (mime === 'application/octet-stream') {
      if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
        mime = 'application/pdf';
      } else if (buffer.subarray(0, 2).toString('ascii') === 'PK') {
        const zipProbe = await JSZip.loadAsync(buffer).catch(() => null);
        if (zipProbe) {
          if (zipProbe.file('word/document.xml')) mime = DOCX_MIME;
          else if (Object.keys(zipProbe.files).some((k) => k.startsWith('ppt/slides/'))) mime = PPTX_MIME;
          else if (zipProbe.file('xl/workbook.xml')) mime = XLSX_MIME;
        }
      } else {
        mime = 'text/plain';
      }
    }

    const isOfficeDoc = mime === DOCX_MIME || mime === PPTX_MIME || mime === XLSX_MIME;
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

    let extractedOfficeText = '';
    if (isOfficeDoc) {
      extractedOfficeText = await extractOfficeXmlText(buffer, mime);
      if (!extractedOfficeText.trim()) {
        return params.lang === 'km'
          ? '📎 បានទទួលឯកសារ Office ប៉ុន្តែមិនអាចស្រង់អក្សរចេញពីឯកសារនេះបានទេ (អាចជាឯកសារស្កេនជារូបភាព ឬជាប់ Password)។'
          : '📎 Received the Office file, but no readable text could be extracted (it may be scanned images or password-protected).';
      }
    }

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = isOfficeDoc
      ? [{ text: `${promptText}\n\nExtracted Document (${params.fileName || mime}):\n${extractedOfficeText.slice(0, 60_000)}` }]
      : isText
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
          maxOutputTokens: 2500,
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

function stripXmlTags(xml: string): string {
  return xml
    .replace(/<\/(?:w:p|a:p|w:tr|row|si)>/gi, '\n')
    .replace(/<\/(?:w:tc|c)>/gi, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function extractOfficeXmlText(buffer: Buffer, mime: string): Promise<string> {
  try {
    const zip = await JSZip.loadAsync(buffer);
    const entries: string[] = [];

    if (mime === DOCX_MIME) {
      const docPaths = Object.keys(zip.files)
        .filter((p) => /^word\/(?:document|header\d*|footer\d*)\.xml$/i.test(p))
        .sort();
      for (const p of docPaths) {
        const xml = await zip.file(p)?.async('text');
        if (xml) entries.push(stripXmlTags(xml));
      }
    } else if (mime === PPTX_MIME) {
      const slidePaths = Object.keys(zip.files)
        .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
        .sort((a, b) => {
          const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
          const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
          return na - nb;
        });
      for (const p of slidePaths) {
        const xml = await zip.file(p)?.async('text');
        if (xml) {
          const num = p.match(/slide(\d+)\.xml/i)?.[1] || '';
          const text = stripXmlTags(xml);
          if (text) entries.push(`[Slide ${num}]\n${text}`);
        }
      }
    } else if (mime === XLSX_MIME) {
      const sharedXml = await zip.file('xl/sharedStrings.xml')?.async('text');
      if (sharedXml) entries.push(stripXmlTags(sharedXml));
      const sheetPaths = Object.keys(zip.files)
        .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
        .sort();
      for (const p of sheetPaths) {
        const xml = await zip.file(p)?.async('text');
        if (xml) entries.push(stripXmlTags(xml));
      }
    }

    return entries.filter(Boolean).join('\n\n').trim();
  } catch {
    return '';
  }
}
