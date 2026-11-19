import fs from 'fs';
import path from 'path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  LAB_CATEGORIES,
  type AiAnalysisResult,
  type AnalysisJob,
  type FactorStatus,
  type HealthLabel,
  type JobWsEvent,
  type TestCategory,
} from '../src/types/lab.ts';
import { getJob, UPLOADS_DIR, updateJobRecord } from './store.ts';

type BroadcastFn = (jobId: string, event: JobWsEvent) => void;

const activeRuns = new Set<string>();

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'کلید دسترسی هوش مصنوعی (GEMINI_API_KEY) در تنظیمات سرور تعریف نشده است.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface OcrPageOutput {
  isLabReport: boolean;
  isBlurryOrUnreadable: boolean;
  qualityScore: number;
  skipReasonFa: string;
  extractedText: string;
}

async function extractPageOcr(
  ai: GoogleGenAI,
  imagePath: string,
  mimeType: string
): Promise<OcrPageOutput> {
  const imageBuffer = fs.readFileSync(imagePath);
  const base64Data = imageBuffer.toString('base64');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mimeType || 'image/jpeg',
            data: base64Data,
          },
        },
        {
          text:
            'این تصویر را از نظر کیفیت و مرتبط بودن با برگه آزمایش پزشکی بررسی کن و سپس متن کامل آزمایش را استخراج نما.\n' +
            'قوانین:\n' +
            '1. اگر تصویر تار، غیرقابل خواندن، یا غیرمرتبط با برگه آزمایش پزشکی (مثلاً عکس منظره، رسید خرید یا کاغذ سفید) است، فیلدهای کیفیت را با دلیل فارسی مشخص کن.\n' +
            '2. اگر برگه آزمایش است، تمام نام آزمایش‌ها، مقادیر عددی، واحدها و محدوده‌های مرجع (Reference Range) را دقیقاً به صورت متن ساختارمند استخراج کن.',
        },
      ],
    },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          isLabReport: {
            type: Type.BOOLEAN,
            description: 'آیا این تصویر یک برگه یا گزارش آزمایش پزشکی است؟',
          },
          isBlurryOrUnreadable: {
            type: Type.BOOLEAN,
            description: 'آیا تصویر بیش از حد تار یا ناخوانا است؟',
          },
          qualityScore: {
            type: Type.INTEGER,
            description: 'امتیاز کیفیت تصویر از 0 تا 100',
          },
          skipReasonFa: {
            type: Type.STRING,
            description:
              'در صورت نامعتبر بودن یا تار بودن، دلیل کوتاه به فارسی (در غیر این صورت رشته خالی)',
          },
          extractedText: {
            type: Type.STRING,
            description: 'متن کامل استخراج‌شده از برگه آزمایش شامل فاکتورها، اعداد و بازه مرجع',
          },
        },
        required: [
          'isLabReport',
          'isBlurryOrUnreadable',
          'qualityScore',
          'skipReasonFa',
          'extractedText',
        ],
      },
    },
  });

  const raw = (response.text ?? '{}').trim();
  return JSON.parse(raw) as OcrPageOutput;
}

function normalizeHealthLabel(label: string): HealthLabel {
  const valid: HealthLabel[] = ['عالی', 'خوب', 'متوسط', 'ضعیف', 'بحرانی'];
  if (valid.includes(label as HealthLabel)) {
    return label as HealthLabel;
  }
  return 'متوسط';
}

function normalizeFactorStatus(status: string): FactorStatus {
  const valid: FactorStatus[] = ['نرمال', 'بالا', 'پایین', 'ناشناخت'];
  if (valid.includes(status as FactorStatus)) {
    return status as FactorStatus;
  }
  return 'ناشناخت';
}

async function analyzeWithLocalOpenAiEndpoint(
  combinedOcrText: string,
  title: string,
  trisomyType?: string
): Promise<AiAnalysisResult> {
  const baseUrl = process.env.LLM_BASE_URL!.replace(/\/$/, '');
  const apiKey = process.env.LLM_API_KEY || 'not-needed';
  const model = process.env.LLM_MODEL || 'nmotron-opencode';

  const systemPrompt =
    'شما یک دستیار پزشکی هوشمند متخصص تفسیر برگه‌های آزمایشگاه بالینی در ایران هستید. ' +
    'فقط و فقط یک JSON معتبر بدون هیچ متن اضافی بازگردانید. تمام توضیحات باید به زبان فارسی روان، دقیق و قابل فهم برای بیمار باشد.';

  const userPrompt = `عنوان آزمایش: ${title}
${trisomyType ? `نوع غربالگری تریزومی: ${trisomyType}\n` : ''}متن استخراج شده (OCR):
${combinedOcrText}

خروجی JSON دقیقاً با این ساختار برگردان:
{
  "test_type": "نوع آزمایش به فارسی",
  "summary_fa": "خلاصه ۲ تا ۳ جمله‌ای به فارسی با اشاره به موارد غیرطبیعی",
  "health_rating": {
    "score": 1 تا 10,
    "label": "یکی از: عالی | خوب | متوسط | ضعیف | بحرانی",
    "reasoning": "یک جمله توضیح امتیاز"
  },
  "tags": [{"category": "نام بخش مثل قند خون یا کلیه یا لیپید", "label": "عالی | خوب | متوسط | ضعیف | بحرانی"}],
  "possible_reasons": ["دلیل ۱", "دلیل ۲", "دلیل ۳"],
  "factors": [
    {
      "name": "نام فاکتور مطابق برگه",
      "value": "مقدار",
      "unit": "واحد",
      "reference_range": "محدوده مرجع",
      "status": "نرمال | بالا | پایین | ناشناخت",
      "explanation_fa": "توضیح یک خطی ساده برای بیمار"
    }
  ]
}`;

  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      response_format: { type: 'json_object' },
    }),
  });

  if (!res.ok) {
    throw new Error(`خطا در ارتباط با سرور مدل محلی (${res.status})`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('پاسخ معتبری از مدل محلی دریافت نشد.');
  }

  const parsed = JSON.parse(content) as {
    test_type: string;
    summary_fa: string;
    health_rating: { score: number; label: string; reasoning: string };
    tags: Array<{ category: string; label: string }> | Record<string, string>;
    possible_reasons: string[];
    factors: Array<{
      name: string;
      value: string;
      unit: string;
      reference_range: string;
      status: string;
      explanation_fa: string;
    }>;
  };

  const tagMap: Record<string, HealthLabel> = {};
  if (Array.isArray(parsed.tags)) {
    for (const item of parsed.tags) {
      if (item.category) {
        tagMap[item.category] = normalizeHealthLabel(item.label);
      }
    }
  } else if (parsed.tags && typeof parsed.tags === 'object') {
    for (const [k, v] of Object.entries(parsed.tags)) {
      tagMap[k] = normalizeHealthLabel(String(v));
    }
  }

  const clampedScore = Math.max(
    1,
    Math.min(10, Math.round(Number(parsed.health_rating?.score || 5)))
  );

  return {
    test_type: parsed.test_type || 'آزمایش پزشکی',
    summary_fa: parsed.summary_fa || '',
    health_rating: {
      score: clampedScore,
      label: normalizeHealthLabel(parsed.health_rating?.label || 'متوسط'),
      reasoning: parsed.health_rating?.reasoning || '',
    },
    tags: tagMap,
    possible_reasons: (parsed.possible_reasons || []).slice(0, 3),
    factors: (parsed.factors || []).map((f) => ({
      name: f.name || '',
      value: String(f.value ?? ''),
      unit: f.unit || '',
      reference_range: f.reference_range || '',
      status: normalizeFactorStatus(f.status),
      explanation_fa: f.explanation_fa || '',
    })),
  };
}

async function analyzeWithGemini(
  ai: GoogleGenAI,
  combinedOcrText: string,
  title: string,
  trisomyType?: string
): Promise<AiAnalysisResult> {
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents:
      `عنوان پرونده آزمایش: ${title}\n` +
      (trisomyType ? `نوع آزمایش غربالگری تریزومی انتخاب‌شده: ${trisomyType}\n` : '') +
      `\nمتن استخراج‌شده از صفحات آزمایش (OCR):\n${combinedOcrText}\n\n` +
      'لطفاً این برگه آزمایش را دقیقاً تحلیل کن و خروجی JSON ساختارمند تولید کن.\n' +
      'نکات مهم:\n' +
      '- تمام متن‌های تحلیلی به زبان فارسی روان، محترمانه و قابل فهم برای بیمار باشد (از اصطلاحات بیش از حد پیچیده پرهیز کن).\n' +
      '- اگر فاکتوری خارج از محدوده مرجع است، وضعیت آن را دقیقاً «بالا» یا «پایین» مشخص کن و در خلاصه به آن اشاره کن.\n' +
      '- اگر برگه مربوط به غربالگری بارداری و تریزومی (سه‌ماهه اول NT/PAPP-A/Free β-hCG، کواد مارکر سه‌ماهه دوم یا NIPT/cfDNA) است، حتماً نسبت ریسک تریزومی ۲۱، ۱۸ و ۱۳، مقدار MoM، ضخامت NT و کسر جنینی (Fetal Fraction) را با وضعیت دقیق استخراج و به زبان آرامش‌بخش توضیح بده.\n' +
      '- بخش tags دسته‌بندی سیستم‌های بدن مرتبط با این آزمایش را شامل شود (مثلاً: قند خون، کلیه، لیپید، خونی، کبد، تیروئید یا تریزومی ۲۱، تریزومی ۱۸، تریزومی ۱۳).\n' +
      '- بخش possible_reasons دقیقاً ۳ دلیل محتمل که پزشک این آزمایش را تجویز کرده است، فهرست کند.\n' +
      '- امتیاز سلامت (score) عددی بین ۱ تا ۱۰ متناسب با نتایج آزمایش باشد.',
    config: {
      systemInstruction:
        'شما دستیار تخصصی تفسیر نتایج آزمایشگاهی برای بیماران و کلینیک‌های ایران هستید. ' +
        'دقت عددی در مقایسه مقدار فاکتور با بازه مرجع را حفظ کنید و توضیحات آموزشی شفاف و غیرتشویش‌زا ارائه دهید. ' +
        'در آزمایش‌های غربالگری بارداری تاکید کنید که نتیجه غربالگری صرفاً برآورد ریسک است و تشخیص قطعی با نظر پزشک زنان یا ژنتیک انجام می‌شود.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          test_type: {
            type: Type.STRING,
            description: 'نوع آزمایش به فارسی (مثلاً آزمایش خون کامل و بیوشیمی)',
          },
          suggested_category: {
            type: Type.STRING,
            description: `دقیقاً یکی از دسته‌های از پیش تعریف‌شده: ${LAB_CATEGORIES.join('، ')}`,
          },
          summary_fa: {
            type: Type.STRING,
            description: 'خلاصه ۲ تا ۳ جمله‌ای به فارسی با تمرکز بر موارد مهم و غیرطبیعی',
          },
          health_rating: {
            type: Type.OBJECT,
            properties: {
              score: { type: Type.INTEGER, description: 'امتیاز کلی سلامت از 1 تا 10' },
              label: {
                type: Type.STRING,
                description: 'دقیقاً یکی از: عالی، خوب، متوسط، ضعیف، بحرانی',
              },
              reasoning: {
                type: Type.STRING,
                description: 'یک جمله کوتاه فارسی برای توضیح علت امتیاز',
              },
            },
            required: ['score', 'label', 'reasoning'],
          },
          tag_items: {
            type: Type.ARRAY,
            description: 'برچسب وضعیت دستگاه‌های بدن مثل قند خون، کلیه، لیپید',
            items: {
              type: Type.OBJECT,
              properties: {
                category: { type: Type.STRING },
                label: {
                  type: Type.STRING,
                  description: 'دقیقاً یکی از: عالی، خوب، متوسط، ضعیف، بحرانی',
                },
              },
              required: ['category', 'label'],
            },
          },
          possible_reasons: {
            type: Type.ARRAY,
            description: '۳ دلیل محتمل تجویز این آزمایش',
            items: { type: Type.STRING },
          },
          factors: {
            type: Type.ARRAY,
            description: 'فهرست تمام فاکتورهای استخراج‌شده از برگه آزمایش',
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING, description: 'نام فاکتور همان‌طور که در برگه چاپ شده' },
                value: { type: Type.STRING, description: 'مقدار اندازه‌گیری‌شده' },
                unit: { type: Type.STRING, description: 'واحد اندازه‌گیری' },
                reference_range: { type: Type.STRING, description: 'محدوده مرجع نرمال' },
                status: {
                  type: Type.STRING,
                  description: 'دقیقاً یکی از: نرمال، بالا، پایین، ناشناخت',
                },
                explanation_fa: {
                  type: Type.STRING,
                  description: 'توضیح یک خطی ساده به فارسی برای بیمار',
                },
              },
              required: [
                'name',
                'value',
                'unit',
                'reference_range',
                'status',
                'explanation_fa',
              ],
            },
          },
        },
        required: [
          'test_type',
          'summary_fa',
          'health_rating',
          'tag_items',
          'possible_reasons',
          'factors',
        ],
      },
    },
  });

  const raw = (response.text ?? '{}').trim();
  const parsed = JSON.parse(raw) as {
    test_type: string;
    suggested_category?: string;
    summary_fa: string;
    health_rating: { score: number; label: string; reasoning: string };
    tag_items: Array<{ category: string; label: string }>;
    possible_reasons: string[];
    factors: Array<{
      name: string;
      value: string;
      unit: string;
      reference_range: string;
      status: string;
      explanation_fa: string;
    }>;
  };

  const tags: Record<string, HealthLabel> = {};
  for (const item of parsed.tag_items || []) {
    if (item.category) {
      tags[item.category] = normalizeHealthLabel(item.label);
    }
  }

  const clampedScore = Math.max(
    1,
    Math.min(10, Math.round(Number(parsed.health_rating?.score || 5)))
  );

  const suggestedCategory: TestCategory = (
    LAB_CATEGORIES as readonly string[]
  ).includes(parsed.suggested_category || '')
    ? (parsed.suggested_category as TestCategory)
    : 'چک‌آپ کامل';

  return {
    test_type: parsed.test_type || 'آزمایش پزشکی',
    suggested_category: suggestedCategory,
    summary_fa: parsed.summary_fa || '',
    health_rating: {
      score: clampedScore,
      label: normalizeHealthLabel(parsed.health_rating?.label || 'متوسط'),
      reasoning: parsed.health_rating?.reasoning || '',
    },
    tags,
    possible_reasons: (parsed.possible_reasons || []).slice(0, 3),
    factors: (parsed.factors || []).map((f) => ({
      name: f.name || '',
      value: String(f.value ?? ''),
      unit: f.unit || '',
      reference_range: f.reference_range || '',
      status: normalizeFactorStatus(f.status),
      explanation_fa: f.explanation_fa || '',
    })),
  };
}

export async function runAnalysisPipeline(
  jobId: string,
  broadcast: BroadcastFn
): Promise<void> {
  if (activeRuns.has(jobId)) return;
  activeRuns.add(jobId);

  try {
    const initial = getJob(jobId);
    if (!initial) return;

    const ai = getGeminiClient();

    const hasImagePages = initial.pages.length > 0;
    const preExistingOcr = initial.ocr_text?.trim() || '';

    let job = updateJobRecord(jobId, (prev) => ({
      ...prev,
      status: 'processing',
      stage: hasImagePages ? 'ocr' : 'ai_validating',
      progress: hasImagePages ? 10 : 60,
      current_page: 1,
      error_message: null,
      ocr_text: hasImagePages ? '' : prev.ocr_text,
      ai_result: null,
      dart_health_score: null,
      pages: prev.pages.map((p) => ({
        ...p,
        status: 'pending',
        ocrText: undefined,
        skipReasonFa: undefined,
      })),
    }))!;

    broadcast(jobId, { type: 'job:snapshot', job });

    const extractedChunks: string[] = [];
    const totalPages = job.pages.length;

    if (!hasImagePages && preExistingOcr) {
      extractedChunks.push(preExistingOcr);
    }

    for (let i = 0; i < totalPages; i++) {
      const pageNum = i + 1;
      const pageObj = job.pages[i];

      job = updateJobRecord(jobId, (prev) => ({
        ...prev,
        stage: 'ocr',
        current_page: pageNum,
        progress: Math.round(10 + (i / Math.max(1, totalPages)) * 40),
        pages: prev.pages.map((p) =>
          p.pageNumber === pageNum ? { ...p, status: 'processing' } : p
        ),
      }))!;
      broadcast(jobId, {
        type: 'ocr:page_started',
        job,
        pageNumber: pageNum,
        message: `صفحه ${pageNum} از ${totalPages} — در حال استخراج متن...`,
      });

      const filePath = path.join(UPLOADS_DIR, pageObj.filename);
      if (!fs.existsSync(filePath)) {
        job = updateJobRecord(jobId, (prev) => ({
          ...prev,
          pages: prev.pages.map((p) =>
            p.pageNumber === pageNum
              ? {
                  ...p,
                  status: 'skipped',
                  skipReasonFa: 'فایل تصویر در سرور یافت نشد.',
                }
              : p
          ),
        }))!;
        broadcast(jobId, {
          type: 'ocr:page_skipped',
          job,
          pageNumber: pageNum,
          message: 'فایل تصویر یافت نشد.',
        });
        continue;
      }

      const ocrResult = await extractPageOcr(ai, filePath, pageObj.mimeType);
      const isInvalid =
        !ocrResult.isLabReport ||
        ocrResult.isBlurryOrUnreadable ||
        !ocrResult.extractedText.trim();

      if (isInvalid) {
        const reason =
          ocrResult.skipReasonFa?.trim() ||
          (!ocrResult.isLabReport
            ? 'تصویر ارسالی مربوط به برگه آزمایش پزشکی نیست.'
            : 'کیفیت یا وضوح تصویر برای استخراج دقیق متن کافی نیست.');

        job = updateJobRecord(jobId, (prev) => ({
          ...prev,
          progress: Math.round(10 + ((i + 1) / Math.max(1, totalPages)) * 40),
          pages: prev.pages.map((p) =>
            p.pageNumber === pageNum
              ? {
                  ...p,
                  status: 'skipped',
                  qualityScore: ocrResult.qualityScore,
                  skipReasonFa: reason,
                }
              : p
          ),
        }))!;
        broadcast(jobId, {
          type: 'ocr:page_skipped',
          job,
          pageNumber: pageNum,
          message: reason,
        });
      } else {
        extractedChunks.push(`--- صفحه ${pageNum} ---\n${ocrResult.extractedText.trim()}`);
        job = updateJobRecord(jobId, (prev) => ({
          ...prev,
          progress: Math.round(10 + ((i + 1) / Math.max(1, totalPages)) * 40),
          pages: prev.pages.map((p) =>
            p.pageNumber === pageNum
              ? {
                  ...p,
                  status: 'extracted',
                  qualityScore: ocrResult.qualityScore,
                  ocrText: ocrResult.extractedText.trim(),
                }
              : p
          ),
        }))!;
        broadcast(jobId, {
          type: 'ocr:page_completed',
          job,
          pageNumber: pageNum,
        });
      }
    }

    if (extractedChunks.length === 0) {
      throw new Error(
        'هیچ صفحه معتبر آزمایشگاهی در تصاویر ارسالی یافت نشد. لطفاً تصاویر واضح‌تری از برگه آزمایش بارگذاری کنید.'
      );
    }

    const combinedOcrText = extractedChunks.join('\n\n');

    // Step 1: Validating data
    job = updateJobRecord(jobId, (prev) => ({
      ...prev,
      stage: 'ai_validating',
      progress: 60,
      ocr_text: combinedOcrText,
    }))!;
    broadcast(jobId, {
      type: 'ai:step',
      job,
      message: 'اعتبارسنجی داده‌ها و ساختار متن استخراج‌شده...',
    });

    await new Promise((r) => setTimeout(r, 450));

    // Step 2: Matching reference ranges
    job = updateJobRecord(jobId, (prev) => ({
      ...prev,
      stage: 'ai_matching',
      progress: 75,
    }))!;
    broadcast(jobId, {
      type: 'ai:step',
      job,
      message: 'تطبیق مقادیر با محدوده مرجع آزمایشگاهی...',
    });

    await new Promise((r) => setTimeout(r, 450));

    // Step 3: Generating clinical insights
    job = updateJobRecord(jobId, (prev) => ({
      ...prev,
      stage: 'ai_insights',
      progress: 88,
    }))!;
    broadcast(jobId, {
      type: 'ai:step',
      job,
      message: 'تولید تحلیل هوشمند و توضیحات ساده به زبان فارسی...',
    });

    const aiResult = process.env.LLM_BASE_URL
      ? await analyzeWithLocalOpenAiEndpoint(combinedOcrText, job.title, job.trisomy_type)
      : await analyzeWithGemini(ai, combinedOcrText, job.title, job.trisomy_type);

    const dartScore = Math.round((aiResult.health_rating.score / 2) * 10) / 10;

    job = updateJobRecord(jobId, (prev) => ({
      ...prev,
      status: 'done',
      stage: 'done',
      progress: 100,
      category:
        prev.category_auto && aiResult.suggested_category
          ? aiResult.suggested_category
          : prev.category,
      ai_result: aiResult,
      dart_health_score: dartScore,
      error_message: null,
    }))!;

    broadcast(jobId, { type: 'job:done', job });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'خطای غیرمنتظره در پردازش آزمایش';
    let friendlyMsg = rawMsg;
    if (rawMsg.includes('API_KEY_INVALID') || rawMsg.includes('403') || rawMsg.includes('400')) {
      friendlyMsg =
        'کلید دسترسی هوش مصنوعی معتبر نیست. لطفاً کلید GEMINI_API_KEY را در تنظیمات بررسی کنید.';
    } else if (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED')) {
      friendlyMsg = 'سهمیه درخواست هوش مصنوعی موقتاً تکمیل شده است. لطفاً کمی بعد دوباره تلاش کنید.';
    }

    const failedJob = updateJobRecord(jobId, (prev) => ({
      ...prev,
      status: 'failed',
      stage: 'failed',
      error_message: friendlyMsg,
    }));

    if (failedJob) {
      broadcast(jobId, {
        type: 'job:failed',
        job: failedJob,
        message: friendlyMsg,
      });
    }
  } finally {
    activeRuns.delete(jobId);
  }
}

export function getSafeAnalysisSummary(job: AnalysisJob): string {
  return job.ai_result?.summary_fa ?? '';
}
