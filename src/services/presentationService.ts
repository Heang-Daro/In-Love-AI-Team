import { randomUUID } from 'node:crypto';
import PptxGenJS from 'pptxgenjs';
import { env } from '../config/env.js';
import { pool } from '../db/database.js';
import type { SupportedLang } from './languageDetector.js';

export interface SlideSpec {
  title: string;
  subtitle?: string;
  bullets: string[];
  notes?: string;
  layout?: 'TITLE' | 'CONTENT';
}

export interface PresentationOutline {
  title: string;
  subtitle?: string;
  lang: SupportedLang;
  slides: SlideSpec[];
}

export type PresentationJobStatus = 'AWAITING_APPROVAL' | 'RUNNING' | 'COMPLETED' | 'FAILED';

export interface PresentationJob {
  id: string;
  conversationId: string;
  userId: string | null;
  status: PresentationJobStatus;
  outline: PresentationOutline;
  createdAt: Date;
  updatedAt: Date;
}

const memoryJobs = new Map<string, PresentationJob>();

function buildFallbackOutline(topic: string, lang: SupportedLang): PresentationOutline {
  const cleanTopic = topic.trim() || (lang === 'km' ? 'បទបង្ហាញគម្រោង' : 'Project Presentation');
  if (lang === 'km') {
    return {
      title: cleanTopic,
      subtitle: `រៀបចំដោយ @${env.CHATINLOVE_BOT_USERNAME.replace(/^@/, '')}`,
      lang,
      slides: [
        {
          layout: 'TITLE',
          title: cleanTopic,
          subtitle: 'ទិដ្ឋភាពទូទៅ និងផែនការអនុវត្ត',
          bullets: [],
          notes: 'សូមស្វាគមន៍មកកាន់បទបង្ហាញនេះ។',
        },
        {
          layout: 'CONTENT',
          title: '១. សេចក្តីផ្តើម និងគោលបំណង',
          bullets: [
            `បញ្ហា និងឱកាសសំខាន់ៗពាក់ព័ន្ធនឹង ${cleanTopic}`,
            'គោលដៅចម្បងដែលក្រុមត្រូវសម្រេចឱ្យបាន',
            'វិសាលភាព និងអ្នកប្រើប្រាស់គោលដៅ',
          ],
          notes: 'ពន្យល់ពីមូលហេតុដែលប្រធានបទនេះសំខាន់សម្រាប់ក្រុម។',
        },
        {
          layout: 'CONTENT',
          title: '២. ចំណុចសំខាន់ និងការវិភាគ',
          bullets: [
            'កត្តាជំរុញជោគជ័យ និងធនធានដែលមានស្រាប់',
            'បញ្ហាប្រឈមដែលអាចកើតមាន និងវិធីដោះស្រាយ',
            'ជម្រើសយុទ្ធសាស្ត្រដែលសមស្របបំផុត',
          ],
          notes: 'បង្ហាញពីការវិភាគស៊ីជម្រៅ និងទិន្នន័យគាំទ្រ។',
        },
        {
          layout: 'CONTENT',
          title: '៣. ផែនការសកម្មភាព',
          bullets: [
            'ជំហានទី ១: រៀបចំតម្រូវការ និងបែងចែកភារកិច្ច',
            'ជំហានទី ២: អនុវត្ត និងតាមដានវឌ្ឍនភាពប្រចាំសប្តាហ៍',
            'ជំហានទី ៣: ត្រួតពិនិត្យគុណភាព និងវាយតម្លៃលទ្ធផល',
          ],
          notes: 'បញ្ជាក់ពីការទទួលខុសត្រូវ និងកាលវិភាគរបស់សមាជិកម្នាក់ៗ។',
        },
        {
          layout: 'CONTENT',
          title: '៤. សេចក្តីសន្និដ្ឋាន និងសំណួរ-ចម្លើយ',
          bullets: [
            'សង្ខេបចំណុចសំខាន់ៗដែលត្រូវចាប់ផ្តើមភ្លាម',
            'ជំហានបន្ទាប់សម្រាប់ការពិភាក្សាក្រុម',
            'សូមអរគុណ! តើមានសំណួរ ឬមតិយោបល់បន្ថែមទេ?',
          ],
          notes: 'បើកឱកាសឱ្យក្រុមសួរសំណួរ និងពិភាក្សាបន្ថែម។',
        },
      ],
    };
  }

  return {
    title: cleanTopic,
    subtitle: `Prepared by @${env.CHATINLOVE_BOT_USERNAME.replace(/^@/, '')}`,
    lang,
    slides: [
      {
        layout: 'TITLE',
        title: cleanTopic,
        subtitle: 'Overview, Strategy & Action Plan',
        bullets: [],
        notes: 'Welcome everyone to this presentation.',
      },
      {
        layout: 'CONTENT',
        title: '1. Context & Objectives',
        bullets: [
          `Why ${cleanTopic} matters right now`,
          'Core goals and measurable success criteria',
          'Target audience and key stakeholders',
        ],
        notes: 'Frame the problem statement and align the audience on objectives.',
      },
      {
        layout: 'CONTENT',
        title: '2. Key Findings & Analysis',
        bullets: [
          'Strengths and existing capabilities we can leverage',
          'Primary risks, bottlenecks, and mitigation strategies',
          'Recommended approach and trade-offs',
        ],
        notes: 'Walk through the analysis and why the chosen path makes sense.',
      },
      {
        layout: 'CONTENT',
        title: '3. Implementation Roadmap',
        bullets: [
          'Phase 1: Align scope, owners, and deliverables',
          'Phase 2: Execute core milestones with weekly check-ins',
          'Phase 3: Validate quality, launch, and gather feedback',
        ],
        notes: 'Highlight ownership and timeline expectations.',
      },
      {
        layout: 'CONTENT',
        title: '4. Summary & Q&A',
        bullets: [
          'Key takeaways and immediate next steps',
          'Open decisions for team discussion',
          'Thank you! Questions & feedback welcome.',
        ],
        notes: 'Invite discussion and confirm next action items.',
      },
    ],
  };
}

export async function generatePresentationOutline(
  topic: string,
  lang: SupportedLang,
  feedback?: string,
): Promise<PresentationOutline> {
  if (!env.GEMINI_API_KEY) {
    return buildFallbackOutline(topic, lang);
  }

  const systemInstruction = [
    'You are a presentation architect for In Love AI Team.',
    `Generate a structured 5 to 6 slide presentation outline in ${lang === 'km' ? 'Khmer (natural, clean Khmer; technical terms may stay in English)' : 'English'}.`,
    'Return ONLY valid JSON matching this schema:',
    '{',
    '  "title": "Presentation Title",',
    '  "subtitle": "Short subtitle",',
    '  "slides": [',
    '    { "layout": "TITLE", "title": "...", "subtitle": "...", "bullets": [], "notes": "..." },',
    '    { "layout": "CONTENT", "title": "...", "bullets": ["...", "...", "..."], "notes": "..." }',
    '  ]',
    '}',
    'Keep each bullet concise (under 18 words) and include helpful speaker notes.',
  ].join('\n');

  const userPrompt = feedback
    ? `Topic: ${topic}\nRevision feedback from user: ${feedback}`
    : `Topic: ${topic}`;

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 1600,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!response.ok) {
      return buildFallbackOutline(topic, lang);
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return buildFallbackOutline(topic, lang);

    const parsed = JSON.parse(rawText) as {
      title?: string;
      subtitle?: string;
      slides?: SlideSpec[];
    };
    if (!Array.isArray(parsed.slides) || parsed.slides.length === 0) {
      return buildFallbackOutline(topic, lang);
    }

    return {
      title: (parsed.title || topic).trim(),
      subtitle: parsed.subtitle?.trim(),
      lang,
      slides: parsed.slides.slice(0, 10).map((s, idx) => ({
        layout: idx === 0 ? 'TITLE' : s.layout === 'TITLE' ? 'TITLE' : 'CONTENT',
        title: (s.title || `Slide ${idx + 1}`).trim(),
        subtitle: s.subtitle?.trim(),
        bullets: Array.isArray(s.bullets) ? s.bullets.map((b) => String(b).trim()).filter(Boolean) : [],
        notes: s.notes?.trim(),
      })),
    };
  } catch {
    return buildFallbackOutline(topic, lang);
  }
}

export async function createPresentationJob(params: {
  conversationId: string;
  userId?: string | null;
  topic: string;
  lang: SupportedLang;
}): Promise<PresentationJob> {
  const id = randomUUID();
  const outline = await generatePresentationOutline(params.topic, params.lang);
  const now = new Date();

  const job: PresentationJob = {
    id,
    conversationId: params.conversationId,
    userId: params.userId || null,
    status: 'AWAITING_APPROVAL',
    outline,
    createdAt: now,
    updatedAt: now,
  };

  if (!pool) {
    memoryJobs.set(id, job);
    return job;
  }

  await pool.query(
    `INSERT INTO ai_agent_jobs (id, conversation_id, user_id, job_type, status, payload_json, created_at, updated_at)
     VALUES ($1, $2, $3, 'PRESENTATION', 'AWAITING_APPROVAL', $4::jsonb, NOW(), NOW())`,
    [id, params.conversationId, params.userId || null, JSON.stringify(outline)],
  );

  return job;
}

export async function getPresentationJob(jobId: string): Promise<PresentationJob | null> {
  if (!pool) {
    return memoryJobs.get(jobId) || null;
  }

  const res = await pool.query<{
    id: string;
    conversation_id: string;
    user_id: string | null;
    status: PresentationJobStatus;
    payload_json: PresentationOutline;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT id, conversation_id, user_id, status, payload_json, created_at, updated_at
     FROM ai_agent_jobs
     WHERE id = $1 AND job_type = 'PRESENTATION'
     LIMIT 1`,
    [jobId],
  );

  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  return {
    id: row.id,
    conversationId: row.conversation_id,
    userId: row.user_id,
    status: row.status,
    outline: row.payload_json,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function revisePresentationJob(
  jobId: string,
  feedback?: string,
): Promise<PresentationJob | null> {
  const existing = await getPresentationJob(jobId);
  if (!existing) return null;

  const revisedOutline = await generatePresentationOutline(
    existing.outline.title,
    existing.outline.lang,
    feedback || (existing.outline.lang === 'km' ? 'សូមកែលម្អខ្លឹមសារឱ្យកាន់តែច្បាស់ និងមានប្រយោជន៍' : 'Improve clarity, structure, and actionable depth'),
  );

  existing.outline = revisedOutline;
  existing.status = 'AWAITING_APPROVAL';
  existing.updatedAt = new Date();

  if (!pool) {
    memoryJobs.set(jobId, existing);
    return existing;
  }

  await pool.query(
    `UPDATE ai_agent_jobs
     SET payload_json = $2::jsonb, status = 'AWAITING_APPROVAL', updated_at = NOW()
     WHERE id = $1`,
    [jobId, JSON.stringify(revisedOutline)],
  );

  return existing;
}

export async function updatePresentationJobStatus(
  jobId: string,
  status: PresentationJobStatus,
  errorText?: string,
): Promise<void> {
  if (!pool) {
    const job = memoryJobs.get(jobId);
    if (job) {
      job.status = status;
      job.updatedAt = new Date();
    }
    return;
  }

  await pool.query(
    `UPDATE ai_agent_jobs
     SET status = $2, error_text = $3, updated_at = NOW()
     WHERE id = $1`,
    [jobId, status, errorText || null],
  );
}

export function formatOutlineMessage(job: PresentationJob): string {
  const { outline } = job;
  const slidesSummary = outline.slides
    .map((s, idx) => {
      const bulletsPreview = s.bullets.length > 0 ? `\n   • ${s.bullets.slice(0, 3).join('\n   • ')}` : '';
      return `${idx + 1}. **${s.title}**${bulletsPreview}`;
    })
    .join('\n');

  if (outline.lang === 'km') {
    return `📊 **គ្រោងបទបង្ហាញ (Slide Outline):** ${outline.title}\n\n${slidesSummary}\n\nសូមចុច **Generate .pptx** ដើម្បីបង្កើតឯកសារ PowerPoint!`;
  }
  return `📊 **Presentation Outline:** ${outline.title}\n\n${slidesSummary}\n\nTap **Generate .pptx** below to build and send the PowerPoint file!`;
}

export async function generatePptxBuffer(outline: PresentationOutline): Promise<Buffer> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const PptxCtor = ((PptxGenJS as unknown as { default?: unknown }).default || PptxGenJS) as new () => any;
  const pptx = new PptxCtor();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = `In Love AI Team (@${env.CHATINLOVE_BOT_USERNAME.replace(/^@/, '')})`;
  pptx.title = outline.title;
  pptx.subject = outline.subtitle || outline.title;

  const totalSlides = outline.slides.length;

  outline.slides.forEach((slideSpec, index) => {
    const slide = pptx.addSlide();
    const isTitleSlide = slideSpec.layout === 'TITLE' || index === 0;

    if (isTitleSlide) {
      slide.background = { color: '0F172A' };
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 0,
        w: 0.25,
        h: 7.5,
        fill: { color: 'E11D48' },
      });
      slide.addText(slideSpec.title, {
        x: 0.9,
        y: 2.1,
        w: 11.4,
        h: 1.8,
        fontSize: 38,
        bold: true,
        color: 'FFFFFF',
        fontFace: 'Arial',
        valign: 'middle',
      });
      if (slideSpec.subtitle || outline.subtitle) {
        slide.addText(slideSpec.subtitle || outline.subtitle || '', {
          x: 0.9,
          y: 4.0,
          w: 11.0,
          h: 0.9,
          fontSize: 18,
          color: 'CBD5E1',
          fontFace: 'Arial',
        });
      }
      slide.addText('In Love AI Team', {
        x: 0.9,
        y: 6.6,
        w: 5.0,
        h: 0.4,
        fontSize: 12,
        color: 'F43F5E',
        bold: true,
        fontFace: 'Arial',
      });
    } else {
      slide.background = { color: 'F8FAFC' };
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 0,
        w: 13.33,
        h: 1.05,
        fill: { color: '0F172A' },
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 1.05,
        w: 13.33,
        h: 0.06,
        fill: { color: 'E11D48' },
      });
      slide.addText(slideSpec.title, {
        x: 0.7,
        y: 0.18,
        w: 11.8,
        h: 0.7,
        fontSize: 24,
        bold: true,
        color: 'FFFFFF',
        fontFace: 'Arial',
        valign: 'middle',
      });

      const bulletItems = slideSpec.bullets.map((bullet) => ({
        text: bullet,
        options: {
          bullet: { indent: 18 },
          paraSpaceAfter: 12,
          fontSize: 18,
          color: '1E293B',
          fontFace: 'Arial',
        },
      }));

      if (bulletItems.length > 0) {
        slide.addText(bulletItems, {
          x: 0.85,
          y: 1.55,
          w: 11.6,
          h: 5.1,
          valign: 'top',
        });
      }

      slide.addText(`${outline.title}  •  ${index + 1} / ${totalSlides}`, {
        x: 0.7,
        y: 6.95,
        w: 11.8,
        h: 0.35,
        fontSize: 10,
        color: '64748B',
        align: 'right',
        fontFace: 'Arial',
      });
    }

    if (slideSpec.notes) {
      slide.addNotes(slideSpec.notes);
    }
  });

  const output = await pptx.write({ outputType: 'nodebuffer' });
  return Buffer.isBuffer(output) ? output : Buffer.from(output as ArrayBuffer);
}
