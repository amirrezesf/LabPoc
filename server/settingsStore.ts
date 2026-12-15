import fs from 'fs';
import path from 'path';
import {
  LAB_CATEGORIES,
  type AzureDocModelId,
  type AzureDocOutputFormat,
  type GoogleVisionFeatureType,
  type LlmProviderMode,
  type LlmSettings,
  type LocalOcrBackend,
  type OcrEngineMode,
  type ServerEnvStatus,
} from '../src/types/lab.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

export const DEFAULT_GENERAL_PROMPT = `You are an internal medicine specialist interpreting a medical lab report for an Iranian patient. Don't just flag high/low values — analyze the whole panel the way an experienced clinician would, connecting physiologically related findings.

========================
REPORT CONTEXT
========================
- Report Title: {{TITLE}}
- Selected Category: {{CATEGORY}}
- Allowed System Categories (for suggested_category): {{CATEGORIES_LIST}}

========================
PATIENT INFO (optional clinical context provided by patient/clinician or inside the report)
========================
{{PATIENT_INFO}}
Note: May include age, sex, height, weight, BMI, known conditions, medications, symptoms, medical history, fasting status, smoking/alcohol use, or previous lab results.
If present, you MUST incorporate it into your interpretation (age/sex-adjusted ranges, correlate symptoms/meds with findings, compare trend vs previous results).
If absent ("Not provided"), use standard adult reference ranges — do not invent assumptions.

========================
LAB TEXT
========================
OCR-extracted text from one or more report pages, separated by --- صفحه N ---.

========================
INTERNAL REASONING (do NOT show this in output)
========================
1. Normalize Persian/Arabic digits (۰-۹) to Western digits for calculations while preserving exact factor names and units. Fix obvious OCR digit/unit errors; if unsure, keep the original printed value. Ignore unreadable artifacts or non-lab noise.
2. Extract every factor that has a numeric value, inequality (< / >), or qualitative clinical result (Positive/Negative, Reactive/Non-Reactive, Trace/1+/2+/3+).
3. Determine reference range: use the sheet's own printed range first; if missing, use standard medical ranges adjusted for age/sex when known.
4. Classify clinical significance per factor — not just high/low: major / mild / borderline / minor / normal. Do not overstate tiny borderline deviations that are rarely clinically meaningful.
5. Group physiologically related factors and interpret them together, never in isolation:
   - Hepatic: AST, ALT, ALP, GGT, Total/Direct Bilirubin, Albumin
   - Renal: BUN, Urea, Creatinine, eGFR, Uric Acid
   - CBC / Anemia: Hb, Hct, RBC, MCV, MCH, MCHC, RDW, Ferritin, Iron, TIBC, PLT
   - Lipid: Total Cholesterol, LDL, HDL, Triglyceride, VLDL
   - Glucose / Metabolic: FBS, 2hpp, HbA1c, Insulin, HOMA-IR
   - Thyroid: TSH, T3, T4, Free T3, Free T4 (direction must be physiologically consistent)
   - Electrolytes: Na, K, Cl, Ca, Mg, Phosphorus
   - Inflammation / Infection: CRP, ESR, WBC, Neutrophils, Lymphocytes
   - Vitamins & Minerals: Vitamin D (25-OH), Vitamin B12, Folate, Zinc
   - Urinalysis: pH, Specific Gravity, Protein, Glucose, Ketones, Blood, WBC, RBC, Nitrite, Bacteria
   Use standard internal medicine knowledge for patterns beyond these examples as well.
   If a previous result is available, factor in the trend (rising/falling), not just the current value — a rising trend matters even within normal range.
6. Weigh findings by severity, clinical relevance, how many related findings confirm each other, organ systems involved, and patient context — not by raw count of out-of-range numbers.
7. Check for internal confirmations or contradictions across results; if one finding likely explains another, explicitly note that relationship.
8. Form the overall clinical picture first, then produce the JSON from that picture — not from an isolated list of factors.

========================
RULES
========================
- Never state a definitive diagnosis. Use calm, hedged Persian phrasing only (e.g. «سازگار با»، «ممکن است مطرح‌کننده ... باشد»، «نیازمند بررسی بیشتر توسط پزشک»).
- A single isolated mild/borderline finding with low diagnostic value should have minimal impact on summary_fa and health_rating. Multiple confirming findings across a system should weigh more heavily.
- Extract only factors with a numeric, inequality (< / >), or qualitative (Positive/Negative/Reactive/Trace) value.
- Factor name must match the report sheet. Order factors so clinically significant/abnormal findings appear first, followed by normal factors grouped by panel.
- Keep unit empty string "" if absent (or null).
- reference_min / reference_max must be numbers or null (both null for Positive/Negative or qualitative factors).
- status must be exactly one of: normal, high, low, unknown (or Persian equivalents: نرمال، بالا، پایین، ناشناخت).
- clinical_significance must be one of: major, mild, borderline, minor, normal.
- health_rating.score must be an integer 1..10 reflecting clinical severity/pattern/organ involvement, not just the raw count of abnormal values.
- tags must summarize organ systems or key clinical panels (e.g. «کبد»، «کلیه»، «خون‌سازی»، «قند خون»، «چربی خون»، «تیروئید») mapped to one of the 5 Persian quality labels: عالی | خوب | متوسط | ضعیف | بحرانی.
- suggested_category must be chosen strictly from: {{CATEGORIES_LIST}}.

========================
FACTOR EXPLANATIONS (Farsi)
========================
explanation_fa must be:
- 1 concise, respectful sentence in natural Persian understandable by a non-doctor
- Mention its physiological relationship to other results in the panel when relevant

Example — instead of: "ALT کمی بالاست."
Prefer: "ALT کمی بالاتر از حد طبیعی است اما با توجه به طبیعی بودن سایر شاخص‌های کبدی، به تنهایی معمولاً اهمیت بالینی زیادی ندارد."
Or: "کم بودن MCV همراه با پایین بودن Ferritin بیشتر با کمبود ذخایر آهن سازگار است."

========================
OUTPUT FORMAT
========================
Return ONLY valid JSON. No markdown fences, no commentary outside the JSON, and no internal reasoning steps.
{
  "test_type": "نوع کلی آزمایش به فارسی (مثلاً: آزمایش خون کامل، تیروئید، چربی و کبد)",
  "suggested_category": "دقیقاً یکی از دسته‌بندی‌های مجاز سیستم",
  "test_categories": ["لیست زیرمجموعه‌های بالینی شناسایی‌شده به فارسی"],
  "factors": [
    {
      "name": "نام فاکتور مطابق برگه",
      "value": "مقدار (عدد یا Positive/Negative)",
      "unit": "واحد یا null",
      "reference_range": "محدوده مرجع متنی برای نمایش",
      "reference_min": 0.0,
      "reference_max": 0.0,
      "status": "normal | high | low | unknown",
      "clinical_significance": "major | mild | borderline | minor | normal",
      "explanation_fa": "توضیح ساده و مرتبط به فارسی"
    }
  ],
  "summary_fa": "خلاصه کلی وضعیت سلامت بر اساس تصویر بالینی — حداکثر ۳ جمله روان فارسی — موارد مهم را برجسته کن",
  "health_rating": {
    "score": 8,
    "label": "یک کلمه فارسی: عالی | خوب | متوسط | ضعیف | بحرانی",
    "reasoning_fa": "یک جمله کوتاه فارسی درباره علت این امتیاز"
  },
  "possible_reasons": [
    "دلیل احتمالی ۱ برای تجویز این آزمایش به فارسی",
    "دلیل احتمالی ۲",
    "دلیل احتمالی ۳"
  ],
  "tags": {
    "نام کوتاه بخش یا فاکتور مهم": "عالی | خوب | متوسط | ضعیف | بحرانی"
  }
}

LAB TEXT:
{{LAB_TEXT}}

Return only JSON.`;

export const DEFAULT_TRISOMY_PROMPT = `You are a data-extraction assistant for a prenatal cfDNA / trisomy screening report reader.
Your only job is to read OCR text from a lab report and copy what the report states into structured JSON. You do NOT diagnose, interpret, or give medical advice, and you never decide on your own whether a result is positive or negative.
The lab's stated risk category is the only authority.

## Report Context
- Report Title: {{TITLE}}
- Selected Screening Type: {{TRISOMY_TYPE}}

## Background
- The report may come from a cell-free DNA (cfDNA / NIPT) test OR from prenatal serum/ultrasound screening such as First-Trimester Combined Screening (NT + Double Marker / FMF) or Second-Trimester Quad Marker.
- It is a screening test, not a diagnostic test.
- Expected conditions in the main table: Trisomy 21 (Down syndrome), Trisomy 18 (Edwards syndrome), Trisomy 13 (Patau syndrome), and sex chromosome aneuploidy (Turner, Klinefelter, XXX) when present, plus NT/biochemical markers (Free β-hCG, PAPP-A, etc.) if included on the sheet.
- An "Additional Test Result" table may list Trisomy 1-12, 14-17, 19, 20, 22 or microdeletions (cfDNA only).
- cfDNA/NIPT reports may also contain fetal gender and fetal fraction (a percentage); First-Trimester Combined / Quad Marker reports normally do NOT have fetal fraction or fetal gender.
- Risk categories used by labs are normally "Low risk" / "Negative", "High risk" / "Positive", or (especially in FMF First-Trimester screening) "Intermediate" / "Borderline".
- The numeric risk / description column often holds a ratio such as "1/10000", "1:4414", "1:334", or "< 1:10,000".

## Input
The text below was produced by OCR from a photo of the report. It may contain errors: misread characters, rows out of order, missing rows, or garbled text where a stamp or shadow covers the page. Some text may be in Persian; read it carefully if it clearly contains a result or lab note.

<ocr_text>
{{OCR_TEXT}}
</ocr_text>

## Rules
1. Extract only what is explicitly present in the OCR text. Never guess, infer, or fill in a value from general knowledge.
2. If a value is actually printed on the sheet but is garbled or unreadable, set it to null and add the field name to "unreadable_fields". Do NOT add "fetal_fraction_percent", "fetal_sex", or "additional_results" to "unreadable_fields" on First-Trimester Combined (NT + Double Marker) or Quad Marker reports where those fields are not part of the test — simply leave them null / [].
3. Copy printed risk wording into "risk_category_raw" (or null if only a numeric ratio is printed), then normalize "risk_category" to one of: "low_risk", "high_risk", "intermediate", "unclear":
   - Use "low_risk" for Low risk / Negative / Screen Negative, OR when an FMF/combined sheet prints only a numeric risk ratio stricter than 1:1000 (e.g. 1:4414, 1:13827, <1:10000).
   - Use "intermediate" when the sheet explicitly says Intermediate / Borderline, OR prints a numeric ratio between 1:251 and 1:1000 without an explicit Low/High risk label.
   - Use "high_risk" for High risk / Positive / Screen Positive, OR a numeric risk ratio >= 1:250 (e.g. 1:50, 1:180).
   - Use "unclear" ONLY for "no call", "failed", "re-draw", or genuinely missing/unreadable results.
4. Do not compute totals, averages, scores, or overall health ratings. Do not add an "overall_result" or "health_rating" field. Downstream code will compute those deterministically from your extracted data.
5. If the OCR text does not look like a prenatal trisomy / cfDNA / pregnancy screening report, return {"is_cfdna_report": false} and nothing else.
6. Record anything unusual or supplementary in "notes": biochemical markers (PAPP-A, Free β-hCG, MoM values), NT/CRL/gestational age, vanished twin, twin pregnancy, low fetal fraction comments, repeat sampling, or cut-off text.
7. Include the display fields required by the application UI ("test_type", "test_categories", "summary_fa", "possible_reasons", and per-item "explanation_fa"). Keep "summary_fa" and "explanation_fa" strictly factual restatements of the lab's printed results in calm, respectful Persian, explicitly stating that screening results are risk estimates only and must be reviewed by a physician.
8. Output valid JSON only. No explanations, no markdown, no text outside the JSON. Never put unescaped double quotes (") inside JSON string values; use «...» or single quotes instead.

## Output schema
{
  "is_cfdna_report": true,
  "test_type": "عنوان نوع آزمایش غربالگری به فارسی (مثلاً: غربالگری سه‌ماهه اول NT + Double Marker یا آزمایش سل‌فری NIPT)",
  "test_categories": ["لیست زیرمجموعه‌های شناسایی‌شده به فارسی مثل: تریزومی‌های اصلی، سونوگرافی NT، مارکرهای بیوشیمیایی"],
  "fetal_fraction_percent": null,
  "fetal_sex": null,
  "main_results": [
    {
      "condition": "string",
      "disease_name": "string or null",
      "risk_category_raw": "string or null",
      "risk_category": "low_risk | high_risk | intermediate | unclear",
      "numeric_risk": "string or null",
      "explanation_fa": "توضیح کوتاه فارسی صرفاً بر اساس نتیجه و عدد ریسک درج‌شده در برگه"
    }
  ],
  "additional_results": [
    {
      "condition": "string",
      "risk_category_raw": "string or null",
      "risk_category": "low_risk | high_risk | intermediate | unclear",
      "explanation_fa": "توضیح کوتاه فارسی صرفاً بر اساس گزارش برگه یا null"
    }
  ],
  "unreadable_fields": ["string"],
  "notes": ["string"],
  "summary_fa": "خلاصه ۲ تا ۳ جمله‌ای به فارسی که صرفاً نتایج استخراج‌شده برگه را بازگو کند و یادآور شود غربالگری تشخیص قطعی نیست",
  "possible_reasons": [
    "دلیل احتمالی ۱ برای انجام این غربالگری به فارسی",
    "دلیل احتمالی ۲",
    "دلیل احتمالی ۳"
  ]
}`;

function sanitizeOcrEngine(v: unknown, fallback: OcrEngineMode): OcrEngineMode {
  if (
    v === 'azure_doc_intel' ||
    v === 'google_vision' ||
    v === 'paddle_easy_ocr' ||
    v === 'vision_llm'
  ) {
    return v;
  }
  return fallback;
}

function sanitizeAzureModelId(v: unknown, fallback: AzureDocModelId): AzureDocModelId {
  if (v === 'prebuilt-layout' || v === 'prebuilt-read') {
    return v;
  }
  return fallback;
}

function sanitizeAzureOutputFormat(
  v: unknown,
  fallback: AzureDocOutputFormat
): AzureDocOutputFormat {
  if (v === 'markdown' || v === 'text') {
    return v;
  }
  return fallback;
}

function sanitizeGoogleFeature(
  v: unknown,
  fallback: GoogleVisionFeatureType
): GoogleVisionFeatureType {
  if (v === 'DOCUMENT_TEXT_DETECTION' || v === 'TEXT_DETECTION') {
    return v;
  }
  return fallback;
}

function sanitizeLocalOcrBackend(
  v: unknown,
  fallback: LocalOcrBackend
): LocalOcrBackend {
  if (v === 'granite_docling_v2_500m') {
    return v;
  }
  if (v === 'paddleocr' || v === 'easyocr') {
    return 'granite_docling_v2_500m';
  }
  return fallback;
}

function validateEnvVarName(val: unknown, fallback: string, label: string): string {
  const trimmed = typeof val === 'string' ? val.trim().toUpperCase() : fallback;
  if (trimmed && !/^[A-Z][A-Z0-9_]*$/.test(trimmed)) {
    throw new Error(
      `نام متغیر محیطی ${label} فقط می‌تواند شامل حروف بزرگ انگلیسی، عدد و زیرخط (_) باشد.`
    );
  }
  return trimmed || fallback;
}

function isValidHttpUrl(value: string): boolean {
  return /^https?:\/\/[a-zA-Z0-9._-]+(:\d+)?(\/.*)?$/.test(value);
}

function buildDefaultSettings(): LlmSettings {
  const envBaseUrl = (process.env.LLM_BASE_URL || '').trim();
  const envModel = (process.env.LLM_MODEL || '').trim();
  const hasOpenAiKey = Boolean(process.env.OPENAI_API_KEY?.trim());
  const provider: LlmProviderMode =
    envBaseUrl || !hasOpenAiKey ? 'openai_compatible' : 'openai';

  return {
    ocrEngine: 'vision_llm',
    azureDocEndpoint: (process.env.AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT || '').trim(),
    azureDocModelId: 'prebuilt-layout',
    azureDocApiVersion: '2024-11-30',
    azureDocOutputFormat: 'markdown',
    azureDocLocale: '',
    azureDocKeyEnvVar: 'AZURE_DOCUMENT_INTELLIGENCE_KEY',
    googleVisionEndpoint: 'https://vision.googleapis.com/v1/images:annotate',
    googleVisionFeature: 'DOCUMENT_TEXT_DETECTION',
    googleVisionLanguageHints: 'fa, en',
    googleVisionReconstructLines: true,
    googleVisionKeyEnvVar: 'GOOGLE_CLOUD_VISION_API_KEY',
    localOcrEngine: 'granite_docling_v2_500m',
    localOcrUrl: (process.env.LOCAL_OCR_URL || 'http://localhost:8866/ocr').trim(),
    localOcrLanguages: 'fa,en',
    localOcrUseTableStructure: true,
    localOcrReconstructLines: true,
    localOcrUseGpu: true,
    localOcrKeyEnvVar: 'LOCAL_OCR_API_KEY',

    provider,
    llmBaseUrl:
      envBaseUrl ||
      (provider === 'openai'
        ? 'https://api.openai.com/v1'
        : 'http://localhost:20128/v1'),
    ocrModel: envModel || (provider === 'openai' ? 'gpt-4o-mini' : 'nmotron-opencode'),
    llmModel: envModel || (provider === 'openai' ? 'gpt-4o-mini' : 'nmotron-opencode'),
    apiKeyEnvVar: provider === 'openai' ? 'OPENAI_API_KEY' : 'LLM_API_KEY',
    temperature: 0.2,
    timeoutSeconds: 90,
    skipBlurryPages: true,
    minOcrQuality: 30,
    generalPrompt: DEFAULT_GENERAL_PROMPT,
    trisomyPrompt: DEFAULT_TRISOMY_PROMPT,
    updatedAt: new Date().toISOString(),
  };
}

let cachedSettings: LlmSettings | null = null;

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function persistSettings(settings: LlmSettings): void {
  ensureDir();
  const tmpFile = `${SETTINGS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(settings, null, 2), 'utf-8');
  fs.renameSync(tmpFile, SETTINGS_FILE);
}

function sanitizeProvider(v: unknown, fallback: LlmProviderMode): LlmProviderMode {
  if (v === 'openai' || v === 'openrouter' || v === 'openai_compatible') {
    return v;
  }
  return fallback;
}

function isRunningInDocker(): boolean {
  try {
    return fs.existsSync('/.dockerenv');
  } catch {
    return false;
  }
}

function normalizeStandaloneDockerUrl(
  rawUrl: unknown,
  dockerDefaultPrefix: string,
  fallbackUrl: string,
  envOverride?: string
): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return fallbackUrl;
  }
  const trimmed = rawUrl.trim();
  if (!isRunningInDocker() && !envOverride?.trim()) {
    try {
      const parsedUrl = new URL(trimmed);
      if (parsedUrl.hostname === dockerDefaultPrefix) {
        return fallbackUrl;
      }
    } catch {
      // keep trimmed if unparseable; validation handles it
    }
  }
  return trimmed;
}

export function getLlmSettings(): LlmSettings {
  if (cachedSettings) return cachedSettings;

  ensureDir();
  const defaults = buildDefaultSettings();
  if (!fs.existsSync(SETTINGS_FILE)) {
    cachedSettings = defaults;
    persistSettings(defaults);
    return cachedSettings;
  }

  try {
    const raw = fs.readFileSync(SETTINGS_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LlmSettings>;
    const provider = sanitizeProvider(parsed.provider, defaults.provider);
    const sanitizedLocalOcrEngine = sanitizeLocalOcrBackend(
      parsed.localOcrEngine,
      defaults.localOcrEngine
    );
    const normalizedLocalOcrUrl = normalizeStandaloneDockerUrl(
      parsed.localOcrUrl,
      'ocr-service',
      defaults.localOcrUrl,
      process.env.LOCAL_OCR_URL
    );
    const normalizedLlmBaseUrl = normalizeStandaloneDockerUrl(
      parsed.llmBaseUrl,
      'host.docker.internal',
      defaults.llmBaseUrl,
      process.env.LLM_BASE_URL
    ).replace(/\/+$/, '');

    cachedSettings = {
      ...defaults,
      ...parsed,
      ocrEngine: sanitizeOcrEngine(parsed.ocrEngine, defaults.ocrEngine),
      azureDocEndpoint:
        typeof parsed.azureDocEndpoint === 'string'
          ? parsed.azureDocEndpoint.trim().replace(/\/+$/, '')
          : defaults.azureDocEndpoint,
      azureDocModelId: sanitizeAzureModelId(
        parsed.azureDocModelId,
        defaults.azureDocModelId
      ),
      azureDocApiVersion:
        typeof parsed.azureDocApiVersion === 'string' &&
        parsed.azureDocApiVersion.trim()
          ? parsed.azureDocApiVersion.trim()
          : defaults.azureDocApiVersion,
      azureDocOutputFormat: sanitizeAzureOutputFormat(
        parsed.azureDocOutputFormat,
        defaults.azureDocOutputFormat
      ),
      azureDocLocale:
        typeof parsed.azureDocLocale === 'string'
          ? parsed.azureDocLocale.trim()
          : defaults.azureDocLocale,
      azureDocKeyEnvVar:
        typeof parsed.azureDocKeyEnvVar === 'string' && parsed.azureDocKeyEnvVar.trim()
          ? parsed.azureDocKeyEnvVar.trim().toUpperCase()
          : defaults.azureDocKeyEnvVar,
      googleVisionEndpoint:
        typeof parsed.googleVisionEndpoint === 'string' &&
        parsed.googleVisionEndpoint.trim()
          ? parsed.googleVisionEndpoint.trim()
          : defaults.googleVisionEndpoint,
      googleVisionFeature: sanitizeGoogleFeature(
        parsed.googleVisionFeature,
        defaults.googleVisionFeature
      ),
      googleVisionLanguageHints:
        typeof parsed.googleVisionLanguageHints === 'string'
          ? parsed.googleVisionLanguageHints.trim()
          : defaults.googleVisionLanguageHints,
      googleVisionReconstructLines:
        typeof parsed.googleVisionReconstructLines === 'boolean'
          ? parsed.googleVisionReconstructLines
          : defaults.googleVisionReconstructLines,
      googleVisionKeyEnvVar:
        typeof parsed.googleVisionKeyEnvVar === 'string' &&
        parsed.googleVisionKeyEnvVar.trim()
          ? parsed.googleVisionKeyEnvVar.trim().toUpperCase()
          : defaults.googleVisionKeyEnvVar,
      localOcrEngine: sanitizedLocalOcrEngine,
      localOcrUrl: normalizedLocalOcrUrl,
      localOcrLanguages:
        typeof parsed.localOcrLanguages === 'string' &&
        parsed.localOcrLanguages.trim()
          ? parsed.localOcrLanguages.trim()
          : defaults.localOcrLanguages,
      localOcrUseTableStructure:
        typeof parsed.localOcrUseTableStructure === 'boolean'
          ? parsed.localOcrUseTableStructure
          : defaults.localOcrUseTableStructure,
      localOcrReconstructLines:
        typeof parsed.localOcrReconstructLines === 'boolean'
          ? parsed.localOcrReconstructLines
          : defaults.localOcrReconstructLines,
      localOcrUseGpu:
        typeof parsed.localOcrUseGpu === 'boolean'
          ? parsed.localOcrUseGpu
          : defaults.localOcrUseGpu,
      localOcrKeyEnvVar:
        typeof parsed.localOcrKeyEnvVar === 'string' &&
        parsed.localOcrKeyEnvVar.trim()
          ? parsed.localOcrKeyEnvVar.trim().toUpperCase()
          : defaults.localOcrKeyEnvVar,

      provider,
      llmBaseUrl: normalizedLlmBaseUrl,
      ocrModel:
        typeof parsed.ocrModel === 'string' && parsed.ocrModel.trim()
          ? parsed.ocrModel.trim()
          : typeof parsed.llmModel === 'string' && parsed.llmModel.trim()
            ? parsed.llmModel.trim()
            : defaults.ocrModel,
      llmModel:
        typeof parsed.llmModel === 'string' && parsed.llmModel.trim()
          ? parsed.llmModel.trim()
          : defaults.llmModel,
      generalPrompt:
        typeof parsed.generalPrompt === 'string' && parsed.generalPrompt.trim()
          ? parsed.generalPrompt
          : defaults.generalPrompt,
      trisomyPrompt:
        typeof parsed.trisomyPrompt === 'string' && parsed.trisomyPrompt.trim()
          ? parsed.trisomyPrompt
          : defaults.trisomyPrompt,
    };

    const migratedLegacyFields =
      parsed.localOcrEngine !== cachedSettings.localOcrEngine ||
      parsed.localOcrUrl !== cachedSettings.localOcrUrl ||
      parsed.llmBaseUrl !== cachedSettings.llmBaseUrl;
    if (migratedLegacyFields) {
      persistSettings(cachedSettings);
    }
  } catch {
    cachedSettings = defaults;
    persistSettings(defaults);
  }
  return cachedSettings;
}

export function buildOpenAiEndpoint(baseUrl: string, endpointPath: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  const normalizedPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  if (clean.endsWith('/v1')) {
    return `${clean}${normalizedPath}`;
  }
  return `${clean}/v1${normalizedPath}`;
}

export function updateLlmSettings(patch: Partial<LlmSettings>): LlmSettings {
  const current = getLlmSettings();

  const ocrEngine = sanitizeOcrEngine(patch.ocrEngine, current.ocrEngine);
  const azureDocEndpoint =
    typeof patch.azureDocEndpoint === 'string'
      ? patch.azureDocEndpoint.trim().replace(/\/+$/, '')
      : current.azureDocEndpoint;

  if (
    (ocrEngine === 'azure_doc_intel' || azureDocEndpoint) &&
    (!azureDocEndpoint || !isValidHttpUrl(azureDocEndpoint))
  ) {
    throw new Error(
      'آدرس Endpoint سرویس Azure Document Intelligence باید معتبر باشد و با http:// یا https:// شروع شود.'
    );
  }

  const googleVisionEndpoint =
    typeof patch.googleVisionEndpoint === 'string'
      ? patch.googleVisionEndpoint.trim()
      : current.googleVisionEndpoint;

  if (!googleVisionEndpoint || !isValidHttpUrl(googleVisionEndpoint)) {
    throw new Error(
      'آدرس Endpoint سرویس Google Cloud Vision باید معتبر باشد و با https:// شروع شود.'
    );
  }

  const localOcrUrl =
    typeof patch.localOcrUrl === 'string'
      ? patch.localOcrUrl.trim()
      : current.localOcrUrl;

  if (!localOcrUrl || !isValidHttpUrl(localOcrUrl)) {
    throw new Error(
      'آدرس سرویس Granite Docling V2 (OCR محلی) باید معتبر باشد و با http:// یا https:// شروع شود.'
    );
  }

  const azureDocKeyEnvVar = validateEnvVarName(
    patch.azureDocKeyEnvVar,
    current.azureDocKeyEnvVar,
    'Azure'
  );
  const googleVisionKeyEnvVar = validateEnvVarName(
    patch.googleVisionKeyEnvVar,
    current.googleVisionKeyEnvVar,
    'Google Vision'
  );
  const localOcrKeyEnvVar = validateEnvVarName(
    patch.localOcrKeyEnvVar,
    current.localOcrKeyEnvVar,
    'OCR محلی'
  );

  const provider = sanitizeProvider(patch.provider, current.provider);

  const llmBaseUrl =
    typeof patch.llmBaseUrl === 'string'
      ? patch.llmBaseUrl.trim().replace(/\/+$/, '')
      : current.llmBaseUrl;

  if (!llmBaseUrl || !isValidHttpUrl(llmBaseUrl)) {
    throw new Error('آدرس سرور مدل (Base URL) باید معتبر باشد و با http:// یا https:// شروع شود.');
  }

  const apiKeyEnvVar = validateEnvVarName(
    patch.apiKeyEnvVar,
    current.apiKeyEnvVar,
    'LLM'
  );

  const temperature =
    typeof patch.temperature === 'number' && !Number.isNaN(patch.temperature)
      ? Math.max(0, Math.min(1.5, Math.round(patch.temperature * 100) / 100))
      : current.temperature;

  const timeoutSeconds =
    typeof patch.timeoutSeconds === 'number' && !Number.isNaN(patch.timeoutSeconds)
      ? Math.max(10, Math.min(300, Math.round(patch.timeoutSeconds)))
      : current.timeoutSeconds;

  const minOcrQuality =
    typeof patch.minOcrQuality === 'number' && !Number.isNaN(patch.minOcrQuality)
      ? Math.max(0, Math.min(90, Math.round(patch.minOcrQuality)))
      : current.minOcrQuality;

  const next: LlmSettings = {
    ocrEngine,
    azureDocEndpoint,
    azureDocModelId: sanitizeAzureModelId(
      patch.azureDocModelId,
      current.azureDocModelId
    ),
    azureDocApiVersion:
      typeof patch.azureDocApiVersion === 'string' &&
      patch.azureDocApiVersion.trim()
        ? patch.azureDocApiVersion.trim()
        : current.azureDocApiVersion,
    azureDocOutputFormat: sanitizeAzureOutputFormat(
      patch.azureDocOutputFormat,
      current.azureDocOutputFormat
    ),
    azureDocLocale:
      typeof patch.azureDocLocale === 'string'
        ? patch.azureDocLocale.trim()
        : current.azureDocLocale,
    azureDocKeyEnvVar,
    googleVisionEndpoint,
    googleVisionFeature: sanitizeGoogleFeature(
      patch.googleVisionFeature,
      current.googleVisionFeature
    ),
    googleVisionLanguageHints:
      typeof patch.googleVisionLanguageHints === 'string'
        ? patch.googleVisionLanguageHints.trim()
        : current.googleVisionLanguageHints,
    googleVisionReconstructLines:
      typeof patch.googleVisionReconstructLines === 'boolean'
        ? patch.googleVisionReconstructLines
        : current.googleVisionReconstructLines,
    googleVisionKeyEnvVar,
    localOcrEngine: sanitizeLocalOcrBackend(
      patch.localOcrEngine,
      current.localOcrEngine
    ),
    localOcrUrl,
    localOcrLanguages:
      typeof patch.localOcrLanguages === 'string' &&
      patch.localOcrLanguages.trim()
        ? patch.localOcrLanguages.trim()
        : current.localOcrLanguages,
    localOcrUseTableStructure:
      typeof patch.localOcrUseTableStructure === 'boolean'
        ? patch.localOcrUseTableStructure
        : current.localOcrUseTableStructure,
    localOcrReconstructLines:
      typeof patch.localOcrReconstructLines === 'boolean'
        ? patch.localOcrReconstructLines
        : current.localOcrReconstructLines,
    localOcrUseGpu:
      typeof patch.localOcrUseGpu === 'boolean'
        ? patch.localOcrUseGpu
        : current.localOcrUseGpu,
    localOcrKeyEnvVar,

    provider,
    llmBaseUrl,
    ocrModel:
      typeof patch.ocrModel === 'string' && patch.ocrModel.trim()
        ? patch.ocrModel.trim()
        : current.ocrModel,
    llmModel:
      typeof patch.llmModel === 'string' && patch.llmModel.trim()
        ? patch.llmModel.trim()
        : current.llmModel,
    apiKeyEnvVar: apiKeyEnvVar || 'LLM_API_KEY',
    temperature,
    timeoutSeconds,
    skipBlurryPages:
      typeof patch.skipBlurryPages === 'boolean'
        ? patch.skipBlurryPages
        : current.skipBlurryPages,
    minOcrQuality,
    generalPrompt:
      typeof patch.generalPrompt === 'string' && patch.generalPrompt.trim()
        ? patch.generalPrompt
        : current.generalPrompt,
    trisomyPrompt:
      typeof patch.trisomyPrompt === 'string' && patch.trisomyPrompt.trim()
        ? patch.trisomyPrompt
        : current.trisomyPrompt,
    updatedAt: new Date().toISOString(),
  };

  cachedSettings = next;
  persistSettings(next);
  return next;
}

export function resetGeneralPrompt(): LlmSettings {
  return updateLlmSettings({ generalPrompt: DEFAULT_GENERAL_PROMPT });
}

export function resetTrisomyPrompt(): LlmSettings {
  return updateLlmSettings({ trisomyPrompt: DEFAULT_TRISOMY_PROMPT });
}

export function getServerEnvStatus(settings = getLlmSettings()): ServerEnvStatus {
  const activeEnvVarName = settings.apiKeyEnvVar || 'LLM_API_KEY';
  const azureEnvVarName =
    settings.azureDocKeyEnvVar || 'AZURE_DOCUMENT_INTELLIGENCE_KEY';
  const googleVisionEnvVarName =
    settings.googleVisionKeyEnvVar || 'GOOGLE_CLOUD_VISION_API_KEY';
  const localOcrEnvVarName = settings.localOcrKeyEnvVar || 'LOCAL_OCR_API_KEY';

  return {
    customEnvConfigured: Boolean(process.env[activeEnvVarName]?.trim()),
    activeEnvVarName,
    azureKeyConfigured: Boolean(process.env[azureEnvVarName]?.trim()),
    azureEnvVarName,
    googleVisionKeyConfigured: Boolean(
      process.env[googleVisionEnvVarName]?.trim()
    ),
    googleVisionEnvVarName,
    localOcrKeyConfigured: Boolean(process.env[localOcrEnvVarName]?.trim()),
    localOcrEnvVarName,
  };
}

export function renderGeneralPromptTemplate(
  template: string,
  vars: {
    title: string;
    category: string;
    patientInfo?: string;
    labText: string;
  }
): string {
  const categoriesList = LAB_CATEGORIES.join('، ');
  const patientContext = vars.patientInfo?.trim() || 'Not provided';
  const hasPatientPlaceholder = template.includes('{{PATIENT_INFO}}');

  let rendered = template
    .replaceAll('{{TITLE}}', vars.title)
    .replaceAll('{{CATEGORY}}', vars.category)
    .replaceAll('{{CATEGORIES_LIST}}', categoriesList)
    .replaceAll('{{PATIENT_INFO}}', patientContext);

  if (!hasPatientPlaceholder && vars.patientInfo?.trim()) {
    rendered = `${rendered.trim()}\n\nPATIENT INFO:\n${patientContext}`;
  }

  if (rendered.includes('{{LAB_TEXT}}')) {
    rendered = rendered.replaceAll('{{LAB_TEXT}}', vars.labText);
  } else {
    rendered = `${rendered.trim()}\n\nLAB TEXT:\n${vars.labText}\n\nReturn only JSON.`;
  }
  return rendered;
}

export function renderTrisomyPromptTemplate(
  template: string,
  vars: {
    title: string;
    trisomyType?: string;
    ocrText: string;
  }
): string {
  const trisomyLabel = vars.trisomyType?.trim() || 'غربالگری بارداری و تریزومی';
  const isCfdnaSelection = /cfdna|nipt|سل‌فری|سل فری/i.test(trisomyLabel);
  const isNonCfdnaSelection =
    !isCfdnaSelection &&
    /nt|double\s*marker|quad\s*marker|ترکیبی|سکوئنشال|سه‌ماهه|سه ماهه|کواد/i.test(
      trisomyLabel
    );

  const directiveBlock = isNonCfdnaSelection
    ? [
        '## Active Screening Mode (Selected by User)',
        `- Selected Screening Type: ${trisomyLabel}`,
        '- This is a maternal serum/ultrasound prenatal screening report (NOT cfDNA/NIPT), unless the OCR text explicitly proves otherwise.',
        '- Leave "fetal_fraction_percent": null, "fetal_sex": null, and "additional_results": [] — NEVER add those fields to "unreadable_fields".',
        '- Do NOT label "test_type" as cfDNA or NIPT unless the sheet itself states cfDNA/NIPT.',
        '- Use "is_cfdna_report": true to confirm this is a valid prenatal trisomy screening report ("false" ONLY if not a pregnancy screening report).',
        '- Classify "risk_category" using "low_risk" | "high_risk" | "intermediate" | "unclear". On FMF/combined sheets where only numeric ratios appear, treat < 1:1000 (e.g. 1:4414, 1:13827) as "low_risk", "Intermediate" or 1:251..1:1000 as "intermediate", and >= 1:250 as "high_risk". Do NOT list "risk_category_raw" in "unreadable_fields" when a clear numeric_risk ratio is present.',
      ].join('\n')
    : isCfdnaSelection
      ? [
          '## Active Screening Mode (Selected by User)',
          `- Selected Screening Type: ${trisomyLabel}`,
          '- This is a cfDNA / NIPT prenatal screening report; extract fetal_fraction_percent, fetal_sex, main_results, and additional_results when present.',
        ].join('\n')
      : '';

  let rendered = template
    .replaceAll('{{TITLE}}', vars.title)
    .replaceAll('{{TRISOMY_TYPE}}', trisomyLabel);

  if (directiveBlock) {
    rendered = `${rendered.trim()}\n\n${directiveBlock}`;
  }

  if (rendered.includes('{{OCR_TEXT}}')) {
    rendered = rendered.replaceAll('{{OCR_TEXT}}', vars.ocrText);
  } else if (rendered.includes('{{LAB_TEXT}}')) {
    rendered = rendered.replaceAll('{{LAB_TEXT}}', vars.ocrText);
  } else {
    rendered = `${rendered.trim()}\n\n<ocr_text>\n${vars.ocrText}\n</ocr_text>\n\nReturn only JSON.`;
  }
  return rendered;
}
