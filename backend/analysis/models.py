import uuid
from django.conf import settings
from django.db import models


class UserProfile(models.Model):
    class Role(models.TextChoices):
        OPERATOR = "operator", "اپراتور / منشی کلینیک"
        PATIENT = "patient", "بیمار"

    class PlanId(models.TextChoices):
        NONE = "none", "بدون طرح"
        PAY_PER_TEST = "pay_per_test", "تحلیل تک‌آزمایش"
        PACK_5 = "pack_5", "بسته ۵ آزمایش"
        MONTHLY_UNLIMITED = "monthly_unlimited", "اشتراک ماهانه نامحدود"

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="profile",
    )
    role = models.CharField(
        max_length=20,
        choices=Role.choices,
        default=Role.PATIENT,
        db_index=True,
    )
    full_name = models.CharField(max_length=255, blank=True, default="")
    phone = models.CharField(max_length=32, blank=True, default="")
    is_primary_operator = models.BooleanField(default=False)
    active_plan = models.CharField(
        max_length=32,
        choices=PlanId.choices,
        default=PlanId.NONE,
    )
    analysis_credits = models.PositiveIntegerField(default=0)
    unlimited_until = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "پروفایل کاربر"
        verbose_name_plural = "پروفایل‌های کاربران"

    def __str__(self) -> str:
        return f"{self.full_name or self.user.username} ({self.role})"


class PaymentRecord(models.Model):
    class PaymentMethod(models.TextChoices):
        ONLINE_GATEWAY = "online_gateway", "پرداخت آنلاین"
        CLINIC_COUNTER = "clinic_counter", "ثبت در پذیرش کلینیک"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="payments",
    )
    plan_id = models.CharField(max_length=32)
    plan_title_fa = models.CharField(max_length=255)
    amount_toman = models.PositiveIntegerField(default=0)
    credits_granted = models.PositiveIntegerField(default=0)
    payment_method = models.CharField(
        max_length=32,
        choices=PaymentMethod.choices,
        default=PaymentMethod.ONLINE_GATEWAY,
    )
    reference_code = models.CharField(max_length=64, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "تراکنش پرداخت"
        verbose_name_plural = "تراکنش‌های پرداخت"

    def __str__(self) -> str:
        return f"{self.reference_code} - {self.plan_title_fa}"


class AnalysisJob(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "در انتظار"
        PROCESSING = "processing", "در حال پردازش"
        DONE = "done", "تکمیل‌شده"
        FAILED = "failed", "ناموفق"

    class Category(models.TextChoices):
        FULL_CHECKUP = "چک‌آپ کامل", "چک‌آپ کامل"
        TRISOMY_PREGNANCY = "غربالگری بارداری و تریزومی", "غربالگری بارداری و تریزومی"
        CBC = "آزمایش خون (CBC)", "آزمایش خون (CBC)"
        GLUCOSE = "قند و دیابت", "قند و دیابت"
        LIPIDS = "چربی خون و قلب", "چربی خون و قلب"
        LIVER = "کبد و گوارش", "کبد و گوارش"
        KIDNEY = "کلیه و مجاری ادراری", "کلیه و مجاری ادراری"
        THYROID = "تیروئید و هورمون‌ها", "تیروئید و هورمون‌ها"
        VITAMINS = "ویتامین‌ها و املاح", "ویتامین‌ها و املاح"
        OTHER = "سایر آزمایش‌ها", "سایر آزمایش‌ها"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="lab_jobs",
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=255)
    category = models.CharField(
        max_length=64,
        choices=Category.choices,
        default=Category.FULL_CHECKUP,
        db_index=True,
    )
    category_auto = models.BooleanField(default=False)
    trisomy_type = models.CharField(max_length=128, blank=True, default="")
    billing_mode = models.CharField(max_length=32, blank=True, default="")
    payment_amount_toman = models.PositiveIntegerField(default=0)
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PENDING,
        db_index=True,
    )
    stage = models.CharField(max_length=40, default="queued")
    progress = models.PositiveSmallIntegerField(default=0)
    current_page = models.PositiveSmallIntegerField(default=0)
    image_keys = models.JSONField(default=list)
    pages_meta = models.JSONField(default=list)
    patient_context = models.TextField(blank=True, default="")
    ocr_text = models.TextField(blank=True, default="")
    ocr_engine_label = models.CharField(max_length=64, blank=True, default="")
    page_count = models.PositiveSmallIntegerField(default=0)
    ai_result = models.JSONField(null=True, blank=True)
    dart_health_score = models.FloatField(null=True, blank=True)
    error_message = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.title} ({self.status})"


class AuditEvent(models.Model):
    job = models.ForeignKey(
        AnalysisJob,
        on_delete=models.CASCADE,
        related_name="audit_events",
    )
    event_type = models.CharField(max_length=64)
    detail = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


DEFAULT_GENERAL_LAB_PROMPT = """You are an internal medicine specialist interpreting a medical lab report for an Iranian patient. Don't just flag high/low values — analyze the whole panel the way an experienced clinician would, connecting physiologically related findings.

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
- status must be exactly one of: normal, high, low, unknown.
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

========================
OUTPUT FORMAT
========================
Return ONLY valid JSON. No markdown fences, no commentary outside the JSON, and no internal reasoning steps.
{
  "test_type": "نوع کلی آزمایش به فارسی",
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
  "summary_fa": "خلاصه کلی وضعیت سلامت بر اساس تصویر بالینی — حداکثر ۳ جمله روان فارسی",
  "health_rating": {
    "score": 8,
    "label": "عالی | خوب | متوسط | ضعیف | بحرانی",
    "reasoning_fa": "یک جمله کوتاه فارسی درباره علت این امتیاز"
  },
  "possible_reasons": ["دلیل احتمالی ۱", "دلیل احتمالی ۲", "دلیل احتمالی ۳"],
  "tags": {"نام کوتاه بخش یا فاکتور مهم": "عالی | خوب | متوسط | ضعیف | بحرانی"}
}

LAB TEXT:
{{LAB_TEXT}}

Return only JSON."""


DEFAULT_TRISOMY_PROMPT = """You are a data-extraction assistant for a prenatal cfDNA / trisomy screening report reader.
Your only job is to read OCR text from a lab report and copy what the report states into structured JSON. You do NOT diagnose, interpret, or give medical advice, and you never decide on your own whether a result is positive or negative.
The lab's stated risk category is the only authority.

## Report Context
- Report Title: {{TITLE}}
- Selected Screening Type: {{TRISOMY_TYPE}}

## Input
<ocr_text>
{{OCR_TEXT}}
</ocr_text>

## Rules
1. Extract only what is explicitly present in the OCR text. Never guess, infer, or fill in a value from general knowledge.
2. If a value is actually printed on the sheet but is garbled or ambiguous, set it to null and add the field name to "unreadable_fields". A wrong value is worse than a missing one.
3. Copy printed risk wording into "risk_category_raw" (or null if only a numeric ratio is printed), then normalize "risk_category" to one of: "low_risk", "high_risk", "intermediate", "unclear".
4. Do not compute totals, averages, scores, or overall health ratings. Downstream code will compute those deterministically from your extracted data.
5. If the OCR text does not look like a prenatal trisomy / cfDNA / pregnancy screening report, return {"is_cfdna_report": false} and nothing else.
6. Record anything unusual or supplementary in "notes" (biochemical markers like PAPP-A, Free β-hCG, NT/CRL, twin pregnancy, vanished twin, low fetal fraction, repeat sampling, cut-off text).
7. Include Persian UI display fields ("test_type", "test_categories", "summary_fa", "possible_reasons", and per-item "explanation_fa") strictly restating the lab's printed risk categories.
8. Output valid JSON only.

## Output schema
{
  "is_cfdna_report": true,
  "test_type": "عنوان نوع آزمایش غربالگری به فارسی",
  "test_categories": ["لیست زیرمجموعه‌های شناسایی‌شده به فارسی"],
  "fetal_fraction_percent": null,
  "fetal_sex": null,
  "main_results": [
    {
      "condition": "string",
      "disease_name": "string or null",
      "risk_category_raw": "string or null",
      "risk_category": "low_risk | high_risk | intermediate | unclear",
      "numeric_risk": "string or null",
      "explanation_fa": "توضیح کوتاه فارسی صرفاً بر اساس نتیجه درج‌شده در برگه"
    }
  ],
  "additional_results": [
    {
      "condition": "string",
      "risk_category_raw": "string or null",
      "risk_category": "low_risk | high_risk | intermediate | unclear",
      "explanation_fa": "توضیح کوتاه فارسی یا null"
    }
  ],
  "unreadable_fields": ["string"],
  "notes": ["string"],
  "summary_fa": "خلاصه ۲ تا ۳ جمله‌ای به فارسی",
  "possible_reasons": [
    "دلیل احتمالی ۱ به فارسی",
    "دلیل احتمالی ۲",
    "دلیل احتمالی ۳"
  ]
}"""


class LlmPromptConfig(models.Model):
    class Provider(models.TextChoices):
        OPENAI = "openai", "OpenAI API"
        OPENROUTER = "openrouter", "OpenRouter"
        OPENAI_COMPATIBLE = "openai_compatible", "OpenAI-Compatible / Local"

    class OcrEngine(models.TextChoices):
        AZURE_DOC_INTEL = "azure_doc_intel", "Azure Document Intelligence"
        GOOGLE_VISION = "google_vision", "Google Cloud Vision"
        PADDLE_EASY_OCR = "paddle_easy_ocr", "Granite Docling V2 500M (Self-Hosted)"
        VISION_LLM = "vision_llm", "Vision LLM"

    name = models.CharField(max_length=100, default="default", unique=True)
    is_active = models.BooleanField(default=True)
    ocr_engine = models.CharField(
        max_length=32,
        choices=OcrEngine.choices,
        default=OcrEngine.VISION_LLM,
    )
    azure_doc_endpoint = models.URLField(blank=True, default="")
    azure_doc_model_id = models.CharField(max_length=64, default="prebuilt-layout")
    azure_doc_api_version = models.CharField(max_length=32, default="2024-11-30")
    azure_doc_output_format = models.CharField(max_length=16, default="markdown")
    azure_doc_locale = models.CharField(max_length=32, blank=True, default="")
    azure_doc_key_env_var = models.CharField(
        max_length=64, default="AZURE_DOCUMENT_INTELLIGENCE_KEY"
    )
    google_vision_endpoint = models.URLField(
        blank=True, default="https://vision.googleapis.com/v1/images:annotate"
    )
    google_vision_feature = models.CharField(
        max_length=64, default="DOCUMENT_TEXT_DETECTION"
    )
    google_vision_language_hints = models.CharField(max_length=64, default="fa, en")
    google_vision_reconstruct_lines = models.BooleanField(default=True)
    google_vision_key_env_var = models.CharField(
        max_length=64, default="GOOGLE_CLOUD_VISION_API_KEY"
    )
    local_ocr_engine = models.CharField(max_length=32, default="granite_docling_v2_500m")
    local_ocr_url = models.URLField(blank=True, default="http://ocr-service:8866/ocr")
    local_ocr_languages = models.CharField(max_length=64, default="fa,en")
    local_ocr_use_table_structure = models.BooleanField(default=True)
    local_ocr_reconstruct_lines = models.BooleanField(default=True)
    local_ocr_use_gpu = models.BooleanField(default=True)
    local_ocr_key_env_var = models.CharField(max_length=64, default="LOCAL_OCR_API_KEY")
    provider = models.CharField(
        max_length=32,
        choices=Provider.choices,
        default=Provider.OPENAI_COMPATIBLE,
    )
    base_url = models.URLField(blank=True, default="")
    ocr_model = models.CharField(max_length=128, default="nmotron-opencode")
    model_name = models.CharField(max_length=128, default="nmotron-opencode")
    api_key_env_var = models.CharField(max_length=64, default="LLM_API_KEY")
    temperature = models.FloatField(default=0.2)
    timeout_seconds = models.PositiveSmallIntegerField(default=90)
    skip_blurry_pages = models.BooleanField(default=True)
    min_ocr_quality = models.PositiveSmallIntegerField(default=30)
    general_prompt = models.TextField(default=DEFAULT_GENERAL_LAB_PROMPT)
    trisomy_prompt = models.TextField(default=DEFAULT_TRISOMY_PROMPT)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "تنظیمات مدل و پرامپت"
        verbose_name_plural = "تنظیمات مدل و پرامپت‌ها"

    def __str__(self) -> str:
        return f"{self.name} ({self.ocr_engine} | {self.provider}: {self.model_name})"
