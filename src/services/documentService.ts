import {
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { env } from '../config/env.js';
import { getLanguageInstruction, sanitizeThaiScript, type SupportedLang } from './languageDetector.js';

export type DocumentFormat = 'docx' | 'txt' | 'md' | 'csv' | 'json' | 'html';

export interface GeneratedDocument {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  format: DocumentFormat;
  title: string;
}

interface DocSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  table?: {
    headers: string[];
    rows: string[][];
  };
}

interface StructuredDocContent {
  title: string;
  subtitle?: string;
  summary?: string;
  sections: DocSection[];
}

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const KHMER_FONT = 'Noto Sans Khmer';

export function detectRequestedDocFormat(text: string): DocumentFormat {
  const lower = (text || '').toLowerCase();
  if (/\bcsv\b/.test(lower)) return 'csv';
  if (/\bjson\b/.test(lower)) return 'json';
  if (/\b(md|markdown)\b/.test(lower)) return 'md';
  if (/\b(html|webpage)\b/.test(lower)) return 'html';
  if (/\b(txt|plain\s*text)\b/.test(lower)) return 'txt';
  return 'docx';
}

function getMimeTypeForFormat(format: DocumentFormat): string {
  switch (format) {
    case 'docx':
      return DOCX_MIME;
    case 'csv':
      return 'text/csv; charset=utf-8';
    case 'json':
      return 'application/json; charset=utf-8';
    case 'md':
      return 'text/markdown; charset=utf-8';
    case 'html':
      return 'text/html; charset=utf-8';
    case 'txt':
    default:
      return 'text/plain; charset=utf-8';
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

function cleanText(text: string, lang: SupportedLang): string {
  const normalized = (text || '').replace(/\*\*|__/g, '').trim();
  return lang === 'km' ? sanitizeThaiScript(normalized) : normalized;
}

function makeTextRun(text: string, opts?: { bold?: boolean; italics?: boolean; size?: number; color?: string }): TextRun {
  return new TextRun({
    text,
    bold: opts?.bold,
    italics: opts?.italics,
    size: opts?.size ?? 22,
    color: opts?.color ?? '1F2937',
    font: KHMER_FONT,
  });
}

function buildStyledTable(headers: string[], rows: string[][], lang: SupportedLang): Table {
  const colCount = Math.max(headers.length, 1);
  const colWidthPct = Math.floor(100 / colCount);
  const cellBorder = {
    style: BorderStyle.SINGLE,
    size: 4,
    color: 'E5E7EB',
  };

  const headerRow = new TableRow({
    tableHeader: true,
    children: headers.map(
      (h) =>
        new TableCell({
          width: { size: colWidthPct, type: WidthType.PERCENTAGE },
          shading: { fill: '9D174D', type: ShadingType.CLEAR },
          borders: { top: cellBorder, bottom: cellBorder, left: cellBorder, right: cellBorder },
          margins: { top: 100, bottom: 100, left: 140, right: 140 },
          children: [
            new Paragraph({
              children: [makeTextRun(cleanText(h, lang), { bold: true, color: 'FFFFFF', size: 21 })],
            }),
          ],
        }),
    ),
  });

  const dataRows = rows.map(
    (row, idx) =>
      new TableRow({
        children: headers.map((_, cIdx) => {
          const cellVal = row[cIdx] ?? '';
          return new TableCell({
            width: { size: colWidthPct, type: WidthType.PERCENTAGE },
            shading: idx % 2 === 1 ? { fill: 'FDF2F8', type: ShadingType.CLEAR } : undefined,
            borders: { top: cellBorder, bottom: cellBorder, left: cellBorder, right: cellBorder },
            margins: { top: 90, bottom: 90, left: 140, right: 140 },
            children: [
              new Paragraph({
                children: [makeTextRun(cleanText(String(cellVal), lang), { size: 20 })],
              }),
            ],
          });
        }),
      }),
  );

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [headerRow, ...dataRows],
  });
}

async function buildDocxBuffer(docData: StructuredDocContent, lang: SupportedLang): Promise<Buffer> {
  const dateLabel = new Date().toISOString().slice(0, 10);
  const preparedBy =
    lang === 'km'
      ? `រៀបចំដោយ In Love Assistance • ${dateLabel}`
      : `Prepared by In Love Assistance • ${dateLabel}`;

  const children: Array<Paragraph | Table> = [
    new Paragraph({
      spacing: { after: 80 },
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 12, color: 'BE185D' },
      },
      children: [
        makeTextRun(cleanText(docData.title, lang), {
          bold: true,
          size: 36,
          color: 'BE185D',
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 200 },
      children: [
        makeTextRun(docData.subtitle ? `${cleanText(docData.subtitle, lang)}  |  ${preparedBy}` : preparedBy, {
          italics: true,
          size: 20,
          color: '6B7280',
        }),
      ],
    }),
  ];

  if (docData.summary?.trim()) {
    children.push(
      new Paragraph({
        spacing: { before: 80, after: 220 },
        shading: { fill: 'FDF2F8', type: ShadingType.CLEAR },
        border: {
          left: { style: BorderStyle.SINGLE, size: 18, color: 'BE185D' },
        },
        indent: { left: 160, right: 160 },
        children: [
          makeTextRun(cleanText(docData.summary, lang), { size: 22, color: '374151' }),
        ],
      }),
    );
  }

  for (const section of docData.sections) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 240, after: 100 },
        children: [
          makeTextRun(cleanText(section.heading, lang), {
            bold: true,
            size: 26,
            color: '9D174D',
          }),
        ],
      }),
    );

    for (const para of section.paragraphs || []) {
      if (!para.trim()) continue;
      children.push(
        new Paragraph({
          spacing: { after: 110, line: 300 },
          children: [makeTextRun(cleanText(para, lang), { size: 22 })],
        }),
      );
    }

    for (const bullet of section.bullets || []) {
      if (!bullet.trim()) continue;
      children.push(
        new Paragraph({
          spacing: { after: 70, line: 280 },
          indent: { left: 360 },
          children: [
            makeTextRun('•  ', { bold: true, color: 'BE185D', size: 22 }),
            makeTextRun(cleanText(bullet, lang), { size: 22 }),
          ],
        }),
      );
    }

    if (section.table?.headers?.length && section.table.rows?.length) {
      children.push(buildStyledTable(section.table.headers, section.table.rows, lang));
      children.push(new Paragraph({ spacing: { after: 140 }, children: [] }));
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 },
          },
        },
        children,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

async function generateStructuredDocxContent(params: {
  topic: string;
  lang: SupportedLang;
  recentHistory?: string;
}): Promise<StructuredDocContent> {
  if (env.GEMINI_API_KEY) {
    const prompt = [
      `You are In Love Assistance creating a comprehensive, executive-grade Word document (.docx) with deep, accurate domain detail.`,
      getLanguageInstruction(params.lang),
      params.recentHistory ? `Agreed discussion & context from chat:\n${params.recentHistory}` : '',
      `User request / topic:\n${params.topic}`,
      `Return STRICT JSON ONLY (no markdown fences) matching this schema:
{
  "title": "Clear document title",
  "subtitle": "Short subtitle or project scope",
  "summary": "3-4 sentence executive summary covering goals, scope, and expected outcomes",
  "sections": [
    {
      "heading": "1. Section heading",
      "paragraphs": ["Thorough, concrete, well-researched paragraph with real technical/domain specifics..."],
      "bullets": ["Detailed actionable point with owner, metric, or technical spec", "Another concrete point"],
      "table": {
        "headers": ["Column 1", "Column 2", "Column 3"],
        "rows": [["Val 1", "Val 2", "Val 3"]]
      }
    }
  ]
}
QUALITY REQUIREMENTS:
- Include 5 to 7 rich, detailed sections covering objectives, architecture/methodology, implementation phases, responsibilities/resources, risks/mitigation, and verification/next steps.
- Every section must have substantive paragraphs AND concrete bullets (never shallow 1-line placeholders).
- Include at least 2 practical tables across the document (e.g., Phase Timeline & Deliverables, Feature/Role Matrix, or Risk & Mitigation).
- Incorporate all specifics agreed upon in the chat context accurately. Never use markdown asterisks (**).`,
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
          generationConfig: {
            temperature: 0.4,
            maxOutputTokens: 4500,
            responseMimeType: 'application/json',
          },
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const raw = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
        const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        const parsed = JSON.parse(cleaned) as Partial<StructuredDocContent>;
        if (parsed.title && Array.isArray(parsed.sections) && parsed.sections.length > 0) {
          return {
            title: parsed.title,
            subtitle: parsed.subtitle,
            summary: parsed.summary,
            sections: parsed.sections,
          };
        }
      }
    } catch {
      // Fall back to deterministic template below
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    title: params.topic,
    subtitle: params.lang === 'km' ? 'ឯកសារគម្រោង' : 'Project Document',
    summary:
      params.lang === 'km'
        ? `ឯកសារនេះត្រូវបានរៀបចំដោយ In Love Assistance សម្រាប់ប្រធានបទ "${params.topic}"។`
        : `Prepared by In Love Assistance for "${params.topic}".`,
    sections: [
      {
        heading: params.lang === 'km' ? '១. សេចក្តីសង្ខេប និងគោលបំណង' : '1. Overview & Objectives',
        paragraphs: [
          params.lang === 'km'
            ? `ផែនការលម្អិត និងជំហានអនុវត្តសម្រាប់ ${params.topic}។`
            : `Detailed plan and execution steps for ${params.topic}.`,
        ],
        bullets: [
          params.lang === 'km' ? 'កំណត់គោលដៅ និងតួនាទីសមាជិកក្រុម' : 'Define scope and team responsibilities',
          params.lang === 'km' ? 'រៀបចំផែនការពេលវេលា និងការត្រួតពិនិត្យគុណភាព' : 'Establish timeline and quality milestones',
        ],
      },
    ],
  };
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
    table { width: 100%; border-collapse: collapse; margin: 16px 0; }
    th, td { border: 1px solid #e5e7eb; padding: 10px 12px; text-align: left; }
    th { background: #fdf2f8; color: #9d174d; }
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

  if (format === 'docx') {
    const structured = await generateStructuredDocxContent({
      topic: cleanTopic,
      lang: params.lang,
      recentHistory: params.recentHistory,
    });
    const buffer = await buildDocxBuffer(structured, params.lang);
    return {
      buffer,
      fileName: buildSafeFileName(cleanTopic, 'docx'),
      mimeType: DOCX_MIME,
      format: 'docx',
      title: structured.title,
    };
  }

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
          generationConfig: { temperature: 0.4, maxOutputTokens: 4000 },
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
