import { useEffect, useRef, useState } from 'react';
import { Button, Input, SegmentedControl, Switch } from 'glisse';
import { GlassCard } from './GlassCard';
import {
  Activity,
  CheckCircle2,
  Cloud,
  Cpu,
  Eye,
  FileCode2,
  Globe,
  HardDrive,
  Loader2,
  RotateCcw,
  Save,
  ScanText,
  Server,
  ShieldCheck,
  Sparkles,
  Wifi,
  XCircle,
} from 'lucide-react';
import type {
  AzureDocModelId,
  AzureDocOutputFormat,
  GoogleVisionFeatureType,
  LlmProviderMode,
  LlmSettings,
  LocalOcrBackend,
  OcrEngineMode,
  ServerEnvStatus,
  SettingsResponse,
  TestConnectionResponse,
  TestOcrResponse,
} from '../types/lab';
import { toPersianDigits } from '../utils/formatters';

type SettingsTab = 'api' | 'prompt';
type PromptTarget = 'general' | 'trisomy';

const GENERAL_PROMPT_PLACEHOLDERS = [
  { token: '{{TITLE}}', label: 'عنوان آزمایش' },
  { token: '{{CATEGORY}}', label: 'دسته‌بندی' },
  { token: '{{CATEGORIES_LIST}}', label: 'فهرست دسته‌ها' },
  { token: '{{PATIENT_INFO}}', label: 'اطلاعات بالینی بیمار' },
  { token: '{{LAB_TEXT}}', label: 'متن OCR آزمایش' },
];

const TRISOMY_PROMPT_PLACEHOLDERS = [
  { token: '{{TITLE}}', label: 'عنوان آزمایش' },
  { token: '{{TRISOMY_TYPE}}', label: 'نوع غربالگری تریزومی' },
  { token: '{{OCR_TEXT}}', label: 'متن OCR گزارش' },
];

const PROVIDER_PRESETS: Array<{
  mode: LlmProviderMode;
  title: string;
  description: string;
  defaultBaseUrl: string;
  defaultModel: string;
  defaultEnvVar: string;
}> = [
  {
    mode: 'openai',
    title: 'OpenAI API',
    description: 'اتصال مستقیم به سرویس رسمی OpenAI و مدل‌های GPT-4o.',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    defaultEnvVar: 'OPENAI_API_KEY',
  },
  {
    mode: 'openrouter',
    title: 'OpenRouter',
    description: 'دسترسی به مدل‌های متنوع ابری و چندوجهی از طریق یک Endpoint واحد.',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    defaultEnvVar: 'OPENROUTER_API_KEY',
  },
  {
    mode: 'openai_compatible',
    title: 'سرور محلی / اختصاصی',
    description: 'اتصال به vLLM، Ollama، LiteLLM یا سرور سازگار با OpenAI.',
    defaultBaseUrl: 'http://localhost:20128/v1',
    defaultModel: 'nmotron-opencode',
    defaultEnvVar: 'LLM_API_KEY',
  },
];

const OCR_ENGINE_PRESETS: Array<{
  mode: OcrEngineMode;
  title: string;
  badge: string;
  description: string;
}> = [
  {
    mode: 'azure_doc_intel',
    title: 'Azure Document Intelligence',
    badge: 'بهترین برای جدول',
    description:
      'تشخیص دقیق جداول و ردیف‌های آزمایشگاهی و تریزومی با خروجی Markdown.',
  },
  {
    mode: 'google_vision',
    title: 'Google Cloud Vision',
    badge: 'دقت بالا فارسی+انگلیسی',
    description:
      'خوانش دقیق متن ترکیبی فارسی و انگلیسی، اعشار و مهرهای کمرنگ با بازسازی ستون.',
  },
  {
    mode: 'paddle_easy_ocr',
    title: 'PaddleOCR / EasyOCR',
    badge: 'سرویس محلی (Self-Hosted)',
    description:
      'استخراج متن روی سرور اختصاصی خودتان بدون ارسال تصاویر به سرویس‌های ابری.',
  },
  {
    mode: 'vision_llm',
    title: 'مدل بینایی (Vision LLM)',
    badge: 'چندوجهی',
    description:
      'استخراج مستقیم متن از تصویر توسط همان مدل بینایی تنظیم‌شده در بخش LLM.',
  },
];

function renderOcrEngineIcon(mode: OcrEngineMode) {
  switch (mode) {
    case 'azure_doc_intel':
      return <Cloud className="h-4 w-4 text-teal-700" aria-hidden="true" />;
    case 'google_vision':
      return <Eye className="h-4 w-4 text-teal-700" aria-hidden="true" />;
    case 'paddle_easy_ocr':
      return <HardDrive className="h-4 w-4 text-teal-700" aria-hidden="true" />;
    default:
      return <Sparkles className="h-4 w-4 text-teal-700" aria-hidden="true" />;
  }
}

function renderProviderIcon(mode: LlmProviderMode) {
  switch (mode) {
    case 'openai':
      return <Cloud className="h-4 w-4 text-teal-700" aria-hidden="true" />;
    case 'openrouter':
      return <Globe className="h-4 w-4 text-teal-700" aria-hidden="true" />;
    default:
      return <Cpu className="h-4 w-4 text-teal-700" aria-hidden="true" />;
  }
}

export function AdminSettingsScreen() {
  const [activeTab, setActiveTab] = useState<SettingsTab>('api');
  const [promptTarget, setPromptTarget] = useState<PromptTarget>('general');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [ocrTesting, setOcrTesting] = useState(false);
  const [resetting, setResetting] = useState(false);

  const [settings, setSettings] = useState<LlmSettings | null>(null);
  const [envStatus, setEnvStatus] = useState<ServerEnvStatus | null>(null);
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [testResult, setTestResult] = useState<TestConnectionResponse | null>(
    null
  );
  const [ocrTestResult, setOcrTestResult] = useState<TestOcrResponse | null>(
    null
  );

  const promptTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch('/api/settings/');
        if (!res.ok) throw new Error('خطا در دریافت تنظیمات سرور');
        const data = (await res.json()) as SettingsResponse;
        if (!active) return;
        setSettings(data.settings);
        setEnvStatus(data.envStatus);
      } catch (err) {
        if (!active) return;
        setFeedback({
          kind: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'امکان دریافت تنظیمات از سرور وجود نداشت.',
        });
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const updateField = <K extends keyof LlmSettings>(
    key: K,
    value: LlmSettings[K]
  ) => {
    setSettings((prev) => (prev ? { ...prev, [key]: value } : prev));
    setFeedback(null);
  };

  const selectProviderPreset = (preset: (typeof PROVIDER_PRESETS)[number]) => {
    setSettings((prev) => {
      if (!prev) return prev;
      const isKnownDefaultUrl =
        !prev.llmBaseUrl ||
        PROVIDER_PRESETS.some((p) => p.defaultBaseUrl === prev.llmBaseUrl);
      const isKnownDefaultModel =
        !prev.llmModel ||
        PROVIDER_PRESETS.some((p) => p.defaultModel === prev.llmModel);
      const isKnownDefaultOcr =
        !prev.ocrModel ||
        PROVIDER_PRESETS.some((p) => p.defaultModel === prev.ocrModel);
      const isKnownDefaultEnv =
        !prev.apiKeyEnvVar ||
        PROVIDER_PRESETS.some((p) => p.defaultEnvVar === prev.apiKeyEnvVar);

      return {
        ...prev,
        provider: preset.mode,
        llmBaseUrl: isKnownDefaultUrl ? preset.defaultBaseUrl : prev.llmBaseUrl,
        llmModel: isKnownDefaultModel ? preset.defaultModel : prev.llmModel,
        ocrModel: isKnownDefaultOcr ? preset.defaultModel : prev.ocrModel,
        apiKeyEnvVar: isKnownDefaultEnv ? preset.defaultEnvVar : prev.apiKeyEnvVar,
      };
    });
    setFeedback(null);
    setTestResult(null);
  };

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/settings/', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'خطا در ذخیره تنظیمات');
      }
      const typed = data as SettingsResponse;
      setSettings(typed.settings);
      setEnvStatus(typed.envStatus);
      setFeedback({
        kind: 'success',
        text: 'تنظیمات مدل و پرامپت با موفقیت ذخیره شد.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text:
          err instanceof Error ? err.message : 'ذخیره تنظیمات با خطا مواجه شد.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    if (!settings) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/settings/test/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: settings.provider,
          llmBaseUrl: settings.llmBaseUrl,
          llmModel: settings.llmModel,
          apiKeyEnvVar: settings.apiKeyEnvVar,
        }),
      });
      const data = (await res.json()) as TestConnectionResponse;
      setTestResult(data);
    } catch {
      setTestResult({
        ok: false,
        provider: settings.provider,
        model: settings.llmModel,
        message: 'خطا در ارسال درخواست تست به سرور.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleTestOcr = async () => {
    if (!settings) return;
    setOcrTesting(true);
    setOcrTestResult(null);
    try {
      const res = await fetch('/api/settings/test-ocr/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const data = (await res.json()) as TestOcrResponse;
      setOcrTestResult(data);
    } catch {
      setOcrTestResult({
        ok: false,
        ocrEngine: settings.ocrEngine,
        message: 'خطا در ارسال درخواست تست موتور OCR به سرور.',
      });
    } finally {
      setOcrTesting(false);
    }
  };

  const handleResetPrompt = async () => {
    setResetting(true);
    setFeedback(null);
    const endpoint =
      promptTarget === 'trisomy'
        ? '/api/settings/reset-trisomy-prompt/'
        : '/api/settings/reset-prompt/';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
      });
      if (!res.ok) throw new Error('خطا در بازگردانی پرامپت');
      const data = (await res.json()) as SettingsResponse;
      setSettings(data.settings);
      setEnvStatus(data.envStatus);
      setFeedback({
        kind: 'success',
        text:
          promptTarget === 'trisomy'
            ? 'پرامپت پیش‌فرض استخراج غربالگری تریزومی بازیابی و ذخیره شد.'
            : 'پرامپت پیش‌فرض متخصص داخلی بازیابی و ذخیره شد.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text:
          err instanceof Error ? err.message : 'خطا در بازگردانی پرامپت پیش‌فرض.',
      });
    } finally {
      setResetting(false);
    }
  };

  const insertPlaceholder = (token: string) => {
    if (!settings) return;
    const fieldKey =
      promptTarget === 'trisomy' ? 'trisomyPrompt' : 'generalPrompt';
    const currentValue = settings[fieldKey];
    const el = promptTextareaRef.current;
    if (!el) {
      updateField(fieldKey, `${currentValue}\n${token}`);
      return;
    }
    const start = el.selectionStart ?? currentValue.length;
    const end = el.selectionEnd ?? currentValue.length;
    const next =
      currentValue.slice(0, start) + token + currentValue.slice(end);
    updateField(fieldKey, next);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  if (loading || !settings) {
    return (
      <section className="px-4 py-8 sm:px-6 lg:px-7">
        <GlassCard className="h-64 animate-pulse rounded-2xl p-6">
          <div className="h-6 w-1/3 rounded bg-slate-900/10" />
          <div className="mt-4 h-4 w-1/2 rounded bg-slate-900/5" />
          <div className="mt-8 h-28 w-full rounded-xl bg-slate-900/5" />
        </GlassCard>
      </section>
    );
  }

  const activeKeyReady = Boolean(envStatus?.customEnvConfigured);

  return (
    <section className="px-4 py-6 pb-16 sm:px-6 lg:px-7">
      {/* Screen Header */}
      <div className="flex flex-col gap-4 border-b border-white/60 pb-5 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
            تنظیمات مدل هوش مصنوعی، موتور OCR و پرامپت‌ها
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            انتخاب و پیکربندی موتور OCR، سرویس LLM و ویرایش پرامپت‌های تحلیل عمومی و تریزومی
          </p>
        </div>

        <div dir="ltr" className="shrink-0 self-start md:self-auto">
          <SegmentedControl
            aria-label="بخش تنظیمات"
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as SettingsTab)}
            style={
              {
                '--lg-tab-width': '144px',
                '--lg-tab-height': '36px',
              } as React.CSSProperties
            }
            items={[
              { value: 'prompt', label: 'پرامپت تحلیل' },
              { value: 'api', label: 'موتور OCR و LLM' },
            ]}
          />
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`mt-5 flex items-center gap-2 rounded-2xl border px-4 py-3 text-xs font-semibold ${
            feedback.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
              : 'border-rose-200 bg-rose-50/90 text-rose-800'
          }`}
        >
          {feedback.kind === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {activeTab === 'api' ? (
        <div className="mt-6 space-y-5">
          {/* OCR Engine Selection & Configuration */}
          <GlassCard className="rounded-2xl p-5 sm:p-6">
            <div className="flex flex-col gap-1 border-b border-slate-900/10 pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <ScanText className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <span>موتور استخراج متن از تصویر (OCR Engine)</span>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  موتور مسئول خواندن متن، اعداد و جدول‌های برگه آزمایش را انتخاب و پیکربندی کنید.
                </p>
              </div>
              <span className="text-[11px] font-semibold text-teal-800">
                مرحله ۱ پردازش (تصویر ← متن ساختاریافته)
              </span>
            </div>

            <div
              role="radiogroup"
              aria-label="انتخاب موتور OCR"
              className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4"
            >
              {OCR_ENGINE_PRESETS.map((preset) => {
                const selected = settings.ocrEngine === preset.mode;
                return (
                  <button
                    key={preset.mode}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      updateField('ocrEngine', preset.mode);
                      setOcrTestResult(null);
                    }}
                    className={`flex flex-col justify-between gap-2 rounded-xl border p-4 text-right transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                      selected
                        ? 'border-teal-700/45 bg-white/90 shadow-[0_4px_14px_rgba(15,118,110,0.12)] ring-1 ring-teal-700/20'
                        : 'border-white/75 bg-white/45 hover:bg-white/70'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                          {renderOcrEngineIcon(preset.mode)}
                          <span>{preset.title}</span>
                        </div>
                        <CheckCircle2
                          className={`h-4 w-4 shrink-0 ${
                            selected ? 'text-teal-700' : 'text-slate-300'
                          }`}
                          aria-hidden="true"
                        />
                      </div>
                      <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
                        {preset.description}
                      </p>
                    </div>
                    <div className="pt-1 text-[10px] font-semibold text-teal-800">
                      {preset.badge}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Selected OCR Engine Specific Configuration */}
            <div className="lab-glass-well mt-4 rounded-xl p-4 sm:p-5">
              {settings.ocrEngine === 'azure_doc_intel' && (
                <div className="space-y-4">
                  <div className="flex flex-col gap-2 border-b border-slate-900/10 pb-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2">
                      <ShieldCheck
                        className={`h-4 w-4 shrink-0 ${
                          envStatus?.azureKeyConfigured
                            ? 'text-emerald-600'
                            : 'text-amber-600'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="font-semibold text-slate-800">
                        {`وضعیت کلید Azure (${settings.azureDocKeyEnvVar}):`}
                      </span>
                      <span
                        className={`font-bold ${
                          envStatus?.azureKeyConfigured
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {envStatus?.azureKeyConfigured
                          ? 'تنظیم‌شده روی سرور'
                          : 'تنظیم‌نشده در متغیرهای محیطی سرور'}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500">
                      مدل prebuilt-layout جداول را به Markdown تبدیل می‌کند.
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div>
                      <label
                        htmlFor="azure-endpoint"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        آدرس Endpoint سرویس Azure
                      </label>
                      <div className="mt-1.5" dir="ltr">
                        <Input
                          id="azure-endpoint"
                          value={settings.azureDocEndpoint}
                          onValueChange={(v) => updateField('azureDocEndpoint', v)}
                          placeholder="https://my-resource.cognitiveservices.azure.com"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="azure-key-env"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        نام متغیر محیطی کلید Azure روی سرور
                      </label>
                      <div className="mt-1.5" dir="ltr">
                        <Input
                          id="azure-key-env"
                          value={settings.azureDocKeyEnvVar}
                          onValueChange={(v) =>
                            updateField('azureDocKeyEnvVar', v.toUpperCase())
                          }
                          placeholder="AZURE_DOCUMENT_INTELLIGENCE_KEY"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label
                        htmlFor="azure-model-id"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        مدل استخراج Azure
                      </label>
                      <select
                        id="azure-model-id"
                        value={settings.azureDocModelId}
                        onChange={(e) =>
                          updateField(
                            'azureDocModelId',
                            e.target.value as AzureDocModelId
                          )
                        }
                        dir="ltr"
                        className="mt-1.5 w-full rounded-xl border border-white/80 bg-white/80 px-3 py-2 text-xs font-medium text-slate-800 outline-none focus:ring-2 focus:ring-teal-600"
                      >
                        <option value="prebuilt-layout">prebuilt-layout (جداول + متن)</option>
                        <option value="prebuilt-read">prebuilt-read (فقط متن)</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="azure-output-format"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        فرمت خروجی
                      </label>
                      <select
                        id="azure-output-format"
                        value={settings.azureDocOutputFormat}
                        onChange={(e) =>
                          updateField(
                            'azureDocOutputFormat',
                            e.target.value as AzureDocOutputFormat
                          )
                        }
                        dir="ltr"
                        className="mt-1.5 w-full rounded-xl border border-white/80 bg-white/80 px-3 py-2 text-xs font-medium text-slate-800 outline-none focus:ring-2 focus:ring-teal-600"
                      >
                        <option value="markdown">markdown (پیشنهادی)</option>
                        <option value="text">text</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="azure-api-version"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        نسخه API
                      </label>
                      <div className="mt-1.5" dir="ltr">
                        <Input
                          id="azure-api-version"
                          value={settings.azureDocApiVersion}
                          onValueChange={(v) => updateField('azureDocApiVersion', v)}
                          placeholder="2024-11-30"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="azure-locale"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        زبان برگه (Locale - اختیاری)
                      </label>
                      <div className="mt-1.5" dir="ltr">
                        <Input
                          id="azure-locale"
                          value={settings.azureDocLocale}
                          onValueChange={(v) => updateField('azureDocLocale', v)}
                          placeholder="auto (یا fa-IR)"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {settings.ocrEngine === 'google_vision' && (
                <div className="space-y-4">
                  <div className="flex flex-col gap-2 border-b border-slate-900/10 pb-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2">
                      <ShieldCheck
                        className={`h-4 w-4 shrink-0 ${
                          envStatus?.googleVisionKeyConfigured
                            ? 'text-emerald-600'
                            : 'text-amber-600'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="font-semibold text-slate-800">
                        {`وضعیت کلید Google Vision (${settings.googleVisionKeyEnvVar}):`}
                      </span>
                      <span
                        className={`font-bold ${
                          envStatus?.googleVisionKeyConfigured
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {envStatus?.googleVisionKeyConfigured
                          ? 'تنظیم‌شده روی سرور'
                          : 'تنظیم‌نشده در متغیرهای محیطی سرور'}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500">
                      مناسب برگه‌های دوزبانه فارسی و انگلیسی با مهر یا نور کم
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div>
                      <label
                        htmlFor="gvision-endpoint"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        آدرس Endpoint سرویس Google Cloud Vision
                      </label>
                      <div className="mt-1.5" dir="ltr">
                        <Input
                          id="gvision-endpoint"
                          value={settings.googleVisionEndpoint}
                          onValueChange={(v) =>
                            updateField('googleVisionEndpoint', v)
                          }
                          placeholder="https://vision.googleapis.com/v1/images:annotate"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="gvision-key-env"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        نام متغیر محیطی کلید Google Vision روی سرور
                      </label>
                      <div className="mt-1.5" dir="ltr">
                        <Input
                          id="gvision-key-env"
                          value={settings.googleVisionKeyEnvVar}
                          onValueChange={(v) =>
                            updateField('googleVisionKeyEnvVar', v.toUpperCase())
                          }
                          placeholder="GOOGLE_CLOUD_VISION_API_KEY"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="gvision-feature"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        نوع تشخیص متن (Feature Type)
                      </label>
                      <select
                        id="gvision-feature"
                        value={settings.googleVisionFeature}
                        onChange={(e) =>
                          updateField(
                            'googleVisionFeature',
                            e.target.value as GoogleVisionFeatureType
                          )
                        }
                        dir="ltr"
                        className="mt-1.5 w-full rounded-xl border border-white/80 bg-white/80 px-3 py-2 text-xs font-medium text-slate-800 outline-none focus:ring-2 focus:ring-teal-600"
                      >
                        <option value="DOCUMENT_TEXT_DETECTION">
                          DOCUMENT_TEXT_DETECTION (پیشنهادی برای برگه آزمایش)
                        </option>
                        <option value="TEXT_DETECTION">TEXT_DETECTION</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="gvision-hints"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        راهنمای زبان‌ها (Language Hints)
                      </label>
                      <div className="mt-1.5" dir="ltr">
                        <Input
                          id="gvision-hints"
                          value={settings.googleVisionLanguageHints}
                          onValueChange={(v) =>
                            updateField('googleVisionLanguageHints', v)
                          }
                          placeholder="fa, en"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 rounded-xl border border-white/75 bg-white/55 px-4 py-3">
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        بازسازی هوشمند ردیف‌ها و ستون‌های جدول (Y/X Alignment)
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        کلمات هم‌سطح را بر اساس مختصات عمودی و افقی با جداکننده «|» مرتب می‌کند تا ستون‌های آزمایش جابه‌جا نشوند.
                      </p>
                    </div>
                    <Switch
                      aria-label="بازسازی هوشمند ردیف‌های جدول"
                      checked={settings.googleVisionReconstructLines}
                      onCheckedChange={(checked) =>
                        updateField('googleVisionReconstructLines', checked)
                      }
                    />
                  </div>
                </div>
              )}

              {settings.ocrEngine === 'paddle_easy_ocr' && (
                <div className="space-y-4">
                  <div className="flex flex-col gap-3 border-b border-slate-900/10 pb-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        انتخاب هسته OCR محلی
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        سرویس FastAPI پایتون شامل هر دو موتور PaddleOCR و EasyOCR است.
                      </p>
                    </div>
                    <div dir="ltr" className="shrink-0">
                      <SegmentedControl
                        aria-label="هسته OCR محلی"
                        value={settings.localOcrEngine}
                        onValueChange={(v) =>
                          updateField('localOcrEngine', v as LocalOcrBackend)
                        }
                        style={
                          {
                            '--lg-tab-width': '118px',
                            '--lg-tab-height': '32px',
                          } as React.CSSProperties
                        }
                        items={[
                          { value: 'easyocr', label: 'EasyOCR' },
                          { value: 'paddleocr', label: 'PaddleOCR' },
                        ]}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div className="md:col-span-2">
                      <label
                        htmlFor="local-ocr-url"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        آدرس میکروسرویس OCR محلی (HTTP Endpoint)
                      </label>
                      <div className="mt-1.5" dir="ltr">
                        <Input
                          id="local-ocr-url"
                          value={settings.localOcrUrl}
                          onValueChange={(v) => updateField('localOcrUrl', v)}
                          placeholder="http://localhost:8866/ocr"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="local-ocr-langs"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        زبان‌ها (Languages)
                      </label>
                      <div className="mt-1.5" dir="ltr">
                        <Input
                          id="local-ocr-langs"
                          value={settings.localOcrLanguages}
                          onValueChange={(v) =>
                            updateField('localOcrLanguages', v)
                          }
                          placeholder="fa,en"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div>
                      <label
                        htmlFor="local-ocr-key-env"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        نام متغیر محیطی توکن سرویس (اختیاری)
                      </label>
                      <div className="mt-1.5" dir="ltr">
                        <Input
                          id="local-ocr-key-env"
                          value={settings.localOcrKeyEnvVar}
                          onValueChange={(v) =>
                            updateField('localOcrKeyEnvVar', v.toUpperCase())
                          }
                          placeholder="LOCAL_OCR_API_KEY"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/75 bg-white/55 px-4 py-2.5">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          استفاده از GPU (CUDA)
                        </div>
                        <p className="text-[11px] text-slate-600">
                          در صورت نصب کارت گرافیک در سرور OCR فعال کنید.
                        </p>
                      </div>
                      <Switch
                        aria-label="استفاده از GPU در OCR محلی"
                        checked={settings.localOcrUseGpu}
                        onCheckedChange={(checked) =>
                          updateField('localOcrUseGpu', checked)
                        }
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/75 bg-white/55 px-4 py-2.5">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          تشخیص جدول (PP-Structure)
                        </div>
                        <p className="text-[11px] text-slate-600">
                          استخراج ساختار جدول در حالت PaddleOCR
                        </p>
                      </div>
                      <Switch
                        aria-label="تشخیص جدول PP-Structure"
                        checked={settings.localOcrUseTableStructure}
                        onCheckedChange={(checked) =>
                          updateField('localOcrUseTableStructure', checked)
                        }
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/75 bg-white/55 px-4 py-2.5">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          مرتب‌سازی سطر و ستون بر اساس مختصات
                        </div>
                        <p className="text-[11px] text-slate-600">
                          تبدیل کادرهای متن به ردیف‌های مرتب آزمایشگاهی
                        </p>
                      </div>
                      <Switch
                        aria-label="مرتب‌سازی سطرها در OCR محلی"
                        checked={settings.localOcrReconstructLines}
                        onCheckedChange={(checked) =>
                          updateField('localOcrReconstructLines', checked)
                        }
                      />
                    </div>
                  </div>
                </div>
              )}

              {settings.ocrEngine === 'vision_llm' && (
                <div className="grid grid-cols-1 items-center gap-4 md:grid-cols-2">
                  <div className="text-xs leading-relaxed text-slate-700">
                    <div className="font-bold text-slate-900">
                      استخراج مستقیم با مدل بینایی چندوجهی (Vision LLM)
                    </div>
                    <p className="mt-1 text-slate-600">
                      تصویر برگه آزمایش مستقیماً به مدل بینایی مشخص‌شده در بخش پایین ارسال می‌شود و نیازی به کلید مجزای Azure یا Google ندارد.
                    </p>
                  </div>
                  <div>
                    <label
                      htmlFor="vision-ocr-model-quick"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      مدل بینایی استخراج تصویر (OCR Model)
                    </label>
                    <div className="mt-1.5" dir="ltr">
                      <Input
                        id="vision-ocr-model-quick"
                        value={settings.ocrModel}
                        onValueChange={(v) => updateField('ocrModel', v)}
                        placeholder="gpt-4o-mini"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* OCR Test Connection Bar */}
            <div className="mt-4 flex flex-col gap-3 border-t border-slate-900/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1 text-xs">
                {ocrTestResult ? (
                  <div
                    className={`flex items-center gap-2 font-semibold ${
                      ocrTestResult.ok ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {ocrTestResult.ok ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>{ocrTestResult.message}</span>
                  </div>
                ) : (
                  <span className="text-slate-600">
                    پس از انتخاب یا ویرایش تنظیمات OCR می‌توانید اتصال آن را جداگانه آزمایش کنید.
                  </span>
                )}
              </div>

              <Button
                variant="glass"
                disabled={ocrTesting}
                icon={
                  ocrTesting ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <ScanText className="h-4 w-4" aria-hidden="true" />
                  )
                }
                onClick={handleTestOcr}
                className="shrink-0 self-end sm:self-auto"
              >
                {ocrTesting ? 'در حال تست OCR...' : 'تست موتور OCR'}
              </Button>
            </div>
          </GlassCard>

          {/* Provider Selection (OpenAI-Compatible Providers Only) */}
          <GlassCard className="rounded-2xl p-5 sm:p-6">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Server className="h-4 w-4 text-teal-700" aria-hidden="true" />
              <span>سرویس‌دهنده مدل هوش مصنوعی (LLM Provider)</span>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              سرویس ابری یا سرور اختصاصی سازگار با استاندارد OpenAI API را انتخاب کنید.
            </p>

            <div
              role="radiogroup"
              aria-label="انتخاب سرویس‌دهنده هوش مصنوعی"
              className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3"
            >
              {PROVIDER_PRESETS.map((preset) => {
                const selected = settings.provider === preset.mode;
                return (
                  <button
                    key={preset.mode}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => selectProviderPreset(preset)}
                    className={`flex items-start justify-between gap-3 rounded-xl border p-4 text-right transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                      selected
                        ? 'border-teal-700/45 bg-white/90 shadow-[0_4px_14px_rgba(15,118,110,0.12)] ring-1 ring-teal-700/20'
                        : 'border-white/75 bg-white/45 hover:bg-white/70'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                        {renderProviderIcon(preset.mode)}
                        <span>{preset.title}</span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600">
                        {preset.description}
                      </p>
                    </div>
                    <CheckCircle2
                      className={`h-4 w-4 shrink-0 ${
                        selected ? 'text-teal-700' : 'text-slate-300'
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>

            {/* Server Env Readiness Banner (Zero raw key UI) */}
            <div className="lab-glass-well mt-4 flex flex-col gap-2 rounded-xl px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck
                  className={`h-4 w-4 shrink-0 ${
                    activeKeyReady ? 'text-emerald-600' : 'text-amber-600'
                  }`}
                  aria-hidden="true"
                />
                <span className="font-semibold text-slate-800">
                  {`وضعیت کلید سرور (${settings.apiKeyEnvVar || 'LLM_API_KEY'}):`}
                </span>
                <span
                  className={`font-bold ${
                    activeKeyReady ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {activeKeyReady
                    ? 'تنظیم‌شده روی سرور'
                    : settings.provider === 'openai_compatible'
                      ? 'تنظیم‌نشده (در سرور محلی اختیاری است)'
                      : 'تنظیم‌نشده در متغیرهای محیطی سرور'}
                </span>
              </div>
              <span className="text-[11px] text-slate-500">
                کلیدهای دسترسی برای امنیت فقط در متغیرهای محیطی سرور نگهداری می‌شوند.
              </span>
            </div>
          </GlassCard>

          {/* Endpoint & Model Configuration */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <GlassCard className="rounded-2xl p-5 sm:p-6">
              <h2 className="border-b border-slate-900/10 pb-3 text-sm font-bold text-slate-900">
                تنظیمات Endpoint و مدل‌ها
              </h2>

              <div className="mt-4 space-y-4">
                <div>
                  <label
                    htmlFor="llm-base-url"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    آدرس پایه سرور مدل (Base URL)
                  </label>
                  <div className="mt-1.5" dir="ltr">
                    <Input
                      id="llm-base-url"
                      value={settings.llmBaseUrl}
                      onValueChange={(v) => updateField('llmBaseUrl', v)}
                      placeholder="https://api.openai.com/v1"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="llm-ocr-model"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      مدل استخراج تصویر (OCR / Vision)
                    </label>
                    <div className="mt-1.5" dir="ltr">
                      <Input
                        id="llm-ocr-model"
                        value={settings.ocrModel}
                        onValueChange={(v) => updateField('ocrModel', v)}
                        placeholder="gpt-4o-mini"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="llm-model-name"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      مدل تفسیر و تحلیل (Analysis Model)
                    </label>
                    <div className="mt-1.5" dir="ltr">
                      <Input
                        id="llm-model-name"
                        value={settings.llmModel}
                        onValueChange={(v) => updateField('llmModel', v)}
                        placeholder="gpt-4o-mini"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="llm-env-var"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    نام متغیر محیطی کلید API روی سرور
                  </label>
                  <div className="mt-1.5" dir="ltr">
                    <Input
                      id="llm-env-var"
                      value={settings.apiKeyEnvVar}
                      onValueChange={(v) =>
                        updateField('apiKeyEnvVar', v.toUpperCase())
                      }
                      placeholder="OPENAI_API_KEY"
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    مقدار کلید به‌صورت مستقیم از همین متغیر محیطی در سمت سرور خوانده می‌شود.
                  </p>
                </div>
              </div>
            </GlassCard>

            {/* Generation & OCR Quality Parameters */}
            <GlassCard className="rounded-2xl p-5 sm:p-6">
              <div className="flex items-center gap-2 border-b border-slate-900/10 pb-3 text-sm font-bold text-slate-900">
                <Activity className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>پارامترهای تولید پاسخ و فیلتر کیفیت OCR</span>
              </div>

              <div className="mt-4 space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="llm-temperature"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      دمای مدل (Temperature: ۰ تا ۱.۵)
                    </label>
                    <div className="mt-1.5" dir="ltr">
                      <Input
                        id="llm-temperature"
                        type="number"
                        step="0.1"
                        min="0"
                        max="1.5"
                        value={String(settings.temperature)}
                        onValueChange={(v) =>
                          updateField(
                            'temperature',
                            Number.isNaN(Number(v)) ? 0.2 : Number(v)
                          )
                        }
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="llm-timeout"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      مهلت پاسخ سرور (ثانیه)
                    </label>
                    <div className="mt-1.5" dir="ltr">
                      <Input
                        id="llm-timeout"
                        type="number"
                        min="10"
                        max="300"
                        value={String(settings.timeoutSeconds)}
                        onValueChange={(v) =>
                          updateField(
                            'timeoutSeconds',
                            Number.isNaN(Number(v)) ? 90 : Number(v)
                          )
                        }
                      />
                    </div>
                  </div>
                </div>

                <div className="lab-glass-well flex items-center justify-between gap-4 rounded-xl px-4 py-3">
                  <div>
                    <div className="text-xs font-bold text-slate-900">
                      رد کردن خودکار صفحات تار یا نامرتبط
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      تصاویر ناخوانا یا غیرمرتبط با آزمایش پیش از تحلیل کنار گذاشته شوند.
                    </p>
                  </div>
                  <Switch
                    aria-label="رد کردن خودکار صفحات تار"
                    checked={settings.skipBlurryPages}
                    onCheckedChange={(checked) =>
                      updateField('skipBlurryPages', checked)
                    }
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                    <span>حداقل امتیاز وضوح OCR</span>
                    <span className="font-mono text-teal-800 tabular-nums">
                      {toPersianDigits(settings.minOcrQuality)} از ۱۰۰
                    </span>
                  </div>
                  <div className="mt-1.5" dir="ltr">
                    <Input
                      aria-label="حداقل امتیاز وضوح OCR"
                      type="number"
                      min="0"
                      max="90"
                      value={String(settings.minOcrQuality)}
                      onValueChange={(v) =>
                        updateField(
                          'minOcrQuality',
                          Number.isNaN(Number(v)) ? 30 : Number(v)
                        )
                      }
                    />
                  </div>
                </div>
              </div>
            </GlassCard>
          </div>

          {/* Connection Test Result + Actions */}
          <GlassCard className="rounded-2xl p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1 text-xs">
                {testResult ? (
                  <div
                    className={`flex items-center gap-2 font-semibold ${
                      testResult.ok ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>{testResult.message}</span>
                  </div>
                ) : (
                  <span className="text-slate-600">
                    پیش از ذخیره می‌توانید ارتباط سرور با مدل انتخاب‌شده را آزمایش کنید.
                  </span>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-3">
                <Button
                  variant="glass"
                  disabled={testing}
                  icon={
                    testing ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Wifi className="h-4 w-4" aria-hidden="true" />
                    )
                  }
                  onClick={handleTestConnection}
                >
                  {testing ? 'در حال تست...' : 'تست اتصال سرور'}
                </Button>

                <Button
                  variant="filled"
                  disabled={saving}
                  icon={
                    saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Save className="h-4 w-4" aria-hidden="true" />
                    )
                  }
                  onClick={handleSave}
                >
                  {saving ? 'در حال ذخیره...' : 'ذخیره تنظیمات'}
                </Button>
              </div>
            </div>
          </GlassCard>
        </div>
      ) : (
        /* Prompt Management Tab */
        <div className="mt-6 space-y-5">
          <GlassCard className="rounded-2xl p-5 sm:p-6">
            <div className="flex flex-col gap-4 border-b border-slate-900/10 pb-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <FileCode2 className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <span>
                    {promptTarget === 'trisomy'
                      ? 'پرامپت استخراج گزارش غربالگری تریزومی (cfDNA / NIPT)'
                      : 'پرامپت تحلیل آزمایش‌های عمومی (غیرتریزومی)'}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  {promptTarget === 'trisomy'
                    ? 'این پرامپت صرفاً مقادیر و دسته‌بندی ریسک درج‌شده در برگه را استخراج می‌کند؛ امتیازدهی و نتیجه‌گیری نهایی به‌صورت قطعی در سرور محاسبه می‌شود.'
                    : 'این پرامپت برای تفسیر بالینی آزمایش‌های عمومی استفاده می‌شود و سیستم‌های مرتبط بدن را با هم تحلیل می‌کند.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <div dir="ltr">
                  <SegmentedControl
                    aria-label="نوع پرامپت"
                    value={promptTarget}
                    onValueChange={(v) => setPromptTarget(v as PromptTarget)}
                    style={
                      {
                        '--lg-tab-width': '138px',
                        '--lg-tab-height': '34px',
                      } as React.CSSProperties
                    }
                    items={[
                      { value: 'trisomy', label: 'غربالگری تریزومی' },
                      { value: 'general', label: 'آزمایش‌های عمومی' },
                    ]}
                  />
                </div>

                <Button
                  variant="glass"
                  disabled={resetting}
                  icon={
                    resetting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    )
                  }
                  onClick={handleResetPrompt}
                  className="whitespace-nowrap"
                >
                  بازگردانی پیش‌فرض
                </Button>
              </div>
            </div>

            {/* Template Variables Helper */}
            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-slate-600">
                متغیرهای پویا (برای درج کلیک کنید):
              </span>
              {(promptTarget === 'trisomy'
                ? TRISOMY_PROMPT_PLACEHOLDERS
                : GENERAL_PROMPT_PLACEHOLDERS
              ).map((item) => (
                <button
                  key={item.token}
                  type="button"
                  onClick={() => insertPlaceholder(item.token)}
                  className="rounded-lg border border-white/80 bg-white/65 px-2.5 py-1 text-[11px] font-medium text-teal-900 transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  <span dir="ltr" className="font-mono font-bold">
                    {item.token}
                  </span>{' '}
                  <span className="text-slate-500">({item.label})</span>
                </button>
              ))}
            </div>

            <div className="lab-glass-well mt-3 rounded-xl px-4 py-2.5 text-[11px] leading-relaxed text-slate-600">
              <span className="font-bold text-slate-800">فیلدهای خروجی متصل به رابط کاربری: </span>
              <span dir="ltr" className="font-mono text-teal-800">
                {promptTarget === 'trisomy'
                  ? 'is_cfdna_report, fetal_fraction_percent, fetal_sex, main_results[], additional_results[], unreadable_fields[], notes[], test_type, test_categories[], summary_fa, possible_reasons[]'
                  : 'suggested_category, test_categories[], clinical_significance, reference_min, reference_max, tags (۵ سطحی)'}
              </span>
            </div>

            <div className="lab-glass-well mt-4 rounded-2xl p-3">
              <textarea
                ref={promptTextareaRef}
                dir="auto"
                aria-label="ویرایشگر پرامپت تحلیل آزمایش"
                value={
                  promptTarget === 'trisomy'
                    ? settings.trisomyPrompt
                    : settings.generalPrompt
                }
                onChange={(e) =>
                  updateField(
                    promptTarget === 'trisomy'
                      ? 'trisomyPrompt'
                      : 'generalPrompt',
                    e.target.value
                  )
                }
                rows={18}
                spellCheck={false}
                className="w-full resize-y bg-transparent p-2 font-mono text-xs leading-relaxed text-slate-800 outline-none"
              />
            </div>

            <div className="mt-4 flex flex-col gap-3 border-t border-slate-900/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-[11px] text-slate-500">
                تغییرات بلافاصله برای تحلیل آزمایش‌های جدید و تلاش‌های مجدد اعمال می‌شود.
              </span>

              <Button
                variant="filled"
                disabled={saving}
                icon={
                  saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Save className="h-4 w-4" aria-hidden="true" />
                  )
                }
                onClick={handleSave}
                className="shrink-0 self-end sm:self-auto"
              >
                {saving ? 'در حال ذخیره...' : 'ذخیره پرامپت'}
              </Button>
            </div>
          </GlassCard>
        </div>
      )}
    </section>
  );
}
