import { env } from '../config/env.js';
import { getLanguageInstruction, sanitizeThaiScript, type SupportedLang } from './languageDetector.js';

export type DocumentFormat = 'html' | 'md' | 'txt' | 'csv' | 'json';

export interface GeneratedDocument {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  format: DocumentFormat;
  title: string;
}

export function detectRequestedDocFormat(text: string): DocumentFormat {
  const lower = (text || '').toLowerCase();
  if (/\bcsv\b/.test(lower)) return 'csv';
  if (/\bjson\b/.test(lower)) return 'json';
  if (/\b(md|markdown)\b/.test(lower)) return 'md';
  if (/\b(html|webpage)\b/.test(lower)) return 'html';
  return 'txt';
}

function getMimeTypeForFormat(format: DocumentFormat): string {
  switch (format) {
    case 'csv':
      return 'text/csv; charset=utf-8';
    case 'json':
      return 'application/json; charset=utf-8';
    case 'md':
      return 'text/markdown; charset=utf-8';
    case 'txt':
      return 'text/plain; charset=utf-8';
    case 'html':
    default:
      return 'text/html; charset=utf-8';
  }
}

function buildSafeFileName(title: string, format: DocumentFormat): string {
  const asciiSlug = title
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 48);
  const base = asciiSlug || `inlove_document_${Date.now()}`;
  return `${base}.${format}`;
}

function wrapHtmlDocument(title: string, bodyHtml: string, lang: SupportedLang): string {
  const safeTitle = title.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    body {
      font-family: 'Noto Sans Khmer', 'Khmer OS Siemreap', 'Segoe UI', system-ui, sans-serif;
      max-width: 820px;
      margin: 40px auto;
      padding: 0 24px 48px;
      line-height: 1.75;
      color: #1f2937;
      background: #ffffff;
    }
    h1 { color: #be185d; border-bottom: 2px solid #fbcfe8; padding-bottom: 10px; }
    h2 { color: #9d174d; margin-top: 28px; }
    h3 { color: #374151; }
    ul, ol { padding-left: 22px; }
    li { margin-bottom: 6px; }
    table { width: 100%; border-collapse: collapse; margin: 16px 0; }
    th, td { border: 1px solid #e5e7eb; padding: 10px 12px; text-align: left; }
    th { background: #fdf2f8; color: #9d174d; }
    .meta { color: #6b7280; font-size: 0.9rem; margin-bottom: 24px; }
  </style>
</head>
<body>
  ${bodyHtml}
</body>
</html>`;
}

export async function generateDocumentFile(params: {
  topic: string;
  lang: SupportedLang;
  format?: DocumentFormat;
  recentHistory?: string;
}): Promise<GeneratedDocument> {
  const format = params.format || detectRequestedDocFormat(params.topic);
  const cleanTopic = params.topic.trim() || (params.lang === 'km' ? 'ឯកសារគម្រោង' : 'Project Document');

  let contentText = '';
  if (env.GEMINI_API_KEY) {
    const formatInstruction =
      format === 'html'
        ? 'Return ONLY clean HTML body fragments (<h1>, <h2>, <p>, <ul>, <table>, etc., NO <html>/<head>/<body> tags and NO markdown code fences).'
        : format === 'json'
          ? 'Return ONLY valid formatted JSON (no markdown code fences).'
          : format === 'csv'
            ? 'Return ONLY valid CSV rows with a header row (no markdown code fences).'
            : format === 'md'
              ? 'Return clean Markdown document content.'
              : 'Return a cleanly formatted plain-text document ready to read directly on mobile/desktop. Use clear section titles, line breaks, numbered steps, and bullet points (•). Do NOT use HTML tags or Markdown syntax (no **, ##, or ```).';

    const prompt = [
      `You are In Love Assistance creating a downloadable ${format.toUpperCase()} document for the user.`,
      getLanguageInstruction(params.lang),
      formatInstruction,
      params.recentHistory ? `Recent chat context:\n${params.recentHistory}` : '',
      `User request / topic:\n${cleanTopic}`,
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
          generationConfig: { temperature: 0.4, maxOutputTokens: 2400 },
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const raw = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
        contentText = raw
          .replace(/^```(?:html|json|csv|md|markdown|txt)?\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  if (!contentText) {
    if (format === 'json') {
      contentText = JSON.stringify({ title: cleanTopic, generatedBy: 'In Love Assistance' }, null, 2);
    } else if (format === 'csv') {
      contentText = `Section,Details\n"Title","${cleanTopic.replace(/"/g, '""')}"`;
    } else if (format === 'html') {
      contentText = `<h1>${cleanTopic.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</h1><p>${
        params.lang === 'km' ? 'រៀបចំដោយ In Love Assistance' : 'Prepared by In Love Assistance'
      }</p>`;
    } else {
      contentText = `${cleanTopic}\n\n${
        params.lang === 'km' ? 'រៀបចំដោយ In Love Assistance' : 'Prepared by In Love Assistance'
      }`;
    }
  }

  if (params.lang === 'km') {
    contentText = sanitizeThaiScript(contentText);
  }

  const finalBody = format === 'html' ? wrapHtmlDocument(cleanTopic, contentText, params.lang) : contentText;
  const needsBom = format === 'txt' || format === 'csv';
  const payload = needsBom ? `\uFEFF${finalBody}` : finalBody;
  return {
    buffer: Buffer.from(payload, 'utf8'),
    fileName: buildSafeFileName(cleanTopic, format),
    mimeType: getMimeTypeForFormat(format),
    format,
    title: cleanTopic,
  };
}
