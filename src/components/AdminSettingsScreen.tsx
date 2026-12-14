import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, SegmentedControl, Switch } from 'glisse';
import { GlassCard } from './GlassCard';
import {
  Activity,
  Check,
  ChevronDown,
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
} from 'lucide-react';
import { toast } from 'sonner';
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
import { apiFetch } from '../utils/apiClient';
import { toPersianDigits } from '../utils/formatters';

type SettingsTab = 'ocr' | 'llm' | 'prompt';
type PromptTarget = 'general' | 'trisomy';

const GENERAL_PROMPT_PLACEHOLDERS = [
  { token: '{{TITLE}}', label: 'عنوان آزمایش' },
  { token: '{{CATEGORY}}', label: 'دسته‌بندی' },
  { token: '{{CATEGORIES_LIST}}', label: 'فهرست دسته‌ها' },
  { token: '{{PATIENT_INFO}}', label: 'اطلاعات بیمار' },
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
  subtitle: string;
  defaultBaseUrl: string;
  defaultModel: string;
  defaultEnvVar: string;
}> = [
  {
    mode: 'openai',
    title: 'OpenAI API',
    subtitle: 'اتصال مستقیم به سرویس رسمی OpenAI و GPT-4o',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    defaultEnvVar: 'OPENAI_API_KEY',
  },
  {
    mode: 'openrouter',
    title: 'OpenRouter',
    subtitle: 'دسترسی به مدل‌های متنوع ابری از یک Endpoint',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    defaultEnvVar: 'OPENROUTER_API_KEY',
  },
  {
    mode: 'openai_compatible',
    title: 'سرور محلی / اختصاصی',
    subtitle: 'vLLM، Ollama، LiteLLM یا سرور سازگار با OpenAI',
    defaultBaseUrl: 'http://localhost:20128/v1',
    defaultModel: 'nmotron-opencode',
    defaultEnvVar: 'LLM_API_KEY',
  },
];

const OCR_ENGINE_PRESETS: Array<{
  mode: OcrEngineMode;
  title: string;
  subtitle: string;
  description: string;
}> = [
  {
    mode: 'azure_doc_intel',
    title: 'Azure Document Intelligence',
    subtitle: 'بهترین برای جداول آزمایشگاهی',
    description:
      'تشخیص دقیق ساختار جدول‌ها، سطرهای آزمایش و تریزومی با خروجی Markdown.',
  },
  {
    mode: 'google_vision',
    title: 'Google Cloud Vision',
    subtitle: 'دقت بالا در متن فارسی + انگلیسی',
    description:
      'خوانش دقیق متن دوزبانه، اعداد اعشاری و مهرهای کمرنگ با بازسازی ستون‌های جدول.',
  },
  {
    mode: 'paddle_easy_ocr',
    title: 'PaddleOCR / EasyOCR',
    subtitle: 'سرویس محلی (Self-Hosted)',
    description:
      'استخراج متن روی سرور اختصاصی خودتان بدون ارسال تصاویر به سرویس‌های ابری.',
  },
  {
    mode: 'vision_llm',
    title: 'مدل بینایی (Vision LLM)',
    subtitle: 'مدل چندوجهی بدون سرویس جداگانه',
    description:
      'استخراج مستقیم متن از تصویر توسط مدل بینایی تنظیم‌شده در بخش مدل و API.',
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
  const [activeTab, setActiveTab] = useState<SettingsTab>('ocr');
  const [promptTarget, setPromptTarget] = useState<PromptTarget>('general');
  const [showSchemaHint, setShowSchemaHint] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [ocrTesting, setOcrTesting] = useState(false);
  const [resetting, setResetting] = useState(false);

  const [settings, setSettings] = useState<LlmSettings | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<string>('');
  const [envStatus, setEnvStatus] = useState<ServerEnvStatus | null>(null);

  const promptTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await apiFetch('/api/settings/');
        if (!res.ok) throw new Error('خطا در دریافت تنظیمات سرور');
        const data = (await res.json()) as SettingsResponse;
        if (!active) return;
        setSettings(data.settings);
        setSavedSnapshot(JSON.stringify(data.settings));
        setEnvStatus(data.envStatus);
      } catch (err) {
        if (!active) return;
        toast.error(
          err instanceof Error
            ? err.message
            : 'امکان دریافت تنظیمات از سرور وجود نداشت.'
        );
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const isDirty = useMemo(() => {
    if (!settings || !savedSnapshot) return false;
    return JSON.stringify(settings) !== savedSnapshot;
  }, [settings, savedSnapshot]);

  const updateField = <K extends keyof LlmSettings>(
    key: K,
    value: LlmSettings[K]
  ) => {
    setSettings((prev) => (prev ? { ...prev, [key]: value } : prev));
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
  };

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      const res = await apiFetch('/api/settings/', {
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
      setSavedSnapshot(JSON.stringify(typed.settings));
      setEnvStatus(typed.envStatus);
      toast.success('تنظیمات با موفقیت ذخیره شد.');
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'ذخیره تنظیمات با خطا مواجه شد.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    if (!settings) return;
    setTesting(true);
    try {
      const res = await apiFetch('/api/settings/test/', {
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
      if (data.ok) {
        toast.success(data.message);
      } else {
        toast.error(data.message);
      }
    } catch {
      toast.error('خطا در ارسال درخواست تست اتصال به سرور.');
    } finally {
      setTesting(false);
    }
  };

  const handleTestOcr = async () => {
    if (!settings) return;
    setOcrTesting(true);
    try {
      const res = await apiFetch('/api/settings/test-ocr/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const data = (await res.json()) as TestOcrResponse;
      if (data.ok) {
        toast.success(data.message, {
          description: data.detail || undefined,
        });
      } else {
        toast.error(data.message, {
          description: data.detail || undefined,
        });
      }
    } catch {
      toast.error('خطا در ارسال درخواست تست موتور OCR به سرور.');
    } finally {
      setOcrTesting(false);
    }
  };

  const handleResetPrompt = async () => {
    setResetting(true);
    const endpoint =
      promptTarget === 'trisomy'
        ? '/api/settings/reset-trisomy-prompt/'
        : '/api/settings/reset-prompt/';
    try {
      const res = await apiFetch(endpoint, { method: 'POST' });
      if (!res.ok) throw new Error('خطا در بازگردانی پرامپت');
      const data = (await res.json()) as SettingsResponse;
      setSettings(data.settings);
      setSavedSnapshot(JSON.stringify(data.settings));
      setEnvStatus(data.envStatus);
      toast.success(
        promptTarget === 'trisomy'
          ? 'پرامپت پیش‌فرض استخراج تریزومی بازیابی و ذخیره شد.'
          : 'پرامپت پیش‌فرض متخصص داخلی بازیابی و ذخیره شد.'
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'خطا در بازگردانی پرامپت پیش‌فرض.'
      );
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
        <GlassCard className="h-72 animate-pulse rounded-2xl p-6">
          <div className="h-6 w-1/3 rounded bg-slate-900/10" />
          <div className="mt-4 h-4 w-1/2 rounded bg-slate-900/5" />
          <div className="mt-8 h-32 w-full rounded-xl bg-slate-900/5" />
        </GlassCard>
      </section>
    );
  }

  const activeOcrPreset =
    OCR_ENGINE_PRESETS.find((p) => p.mode === settings.ocrEngine) ??
    OCR_ENGINE_PRESETS[0];
  const activeProviderPreset =
    PROVIDER_PRESETS.find((p) => p.mode === settings.provider) ??
    PROVIDER_PRESETS[0];
  const activeKeyReady = Boolean(envStatus?.customEnvConfigured);

  return (
    <section className="px-4 py-6 pb-16 sm:px-6 lg:px-7">
      {/* Top Header with 3-Section Navigation & Sticky-Free Primary Save */}
      <div className="flex flex-col gap-4 border-b border-white/60 pb-5 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
              تنظیمات سیستم
            </h1>
            {isDirty && (
              <span className="text-xs font-semibold text-amber-700">
                · تغییرات ذخیره‌نشده
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-600">
            مدیریت موتور OCR، سرویس مدل هوش مصنوعی و پرامپت‌های تحلیل گزارش‌ها
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 xl:justify-end">
          <div dir="ltr" className="shrink-0">
            <SegmentedControl
              aria-label="بخش‌های تنظیمات"
              value={activeTab}
              onValueChange={(v) => setActiveTab(v as SettingsTab)}
              style={
                {
                  '--lg-tab-width': '114px',
                  '--lg-tab-height': '36px',
                } as React.CSSProperties
              }
              items={[
                { value: 'prompt', label: 'پرامپت‌ها' },
                { value: 'llm', label: 'مدل و API' },
                { value: 'ocr', label: 'موتور OCR' },
              ]}
            />
          </div>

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
            className="shrink-0 whitespace-nowrap"
          >
            {saving ? 'در حال ذخیره...' : 'ذخیره تنظیمات'}
          </Button>
        </div>
      </div>

      {/* TAB 1: OCR ENGINE */}
      {activeTab === 'ocr' && (
        <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Right Rail: Engine Selector + Image Quality Filter */}
          <div className="space-y-5 lg:col-span-4">
            <GlassCard className="rounded-2xl p-4 sm:p-5">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-900">
                <ScanText className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>انتخاب موتور OCR</span>
              </div>

              <div
                role="radiogroup"
                aria-label="انتخاب موتور OCR"
                className="space-y-1.5"
              >
                {OCR_ENGINE_PRESETS.map((preset) => {
                  const selected = settings.ocrEngine === preset.mode;
                  return (
                    <button
                      key={preset.mode}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => updateField('ocrEngine', preset.mode)}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-right transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        selected
                          ? 'bg-white/95 text-slate-900 shadow-[0_2px_10px_rgba(15,118,110,0.10)] ring-1 ring-teal-700/25'
                          : 'text-slate-700 hover:bg-white/55'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="shrink-0">
                          {renderOcrEngineIcon(preset.mode)}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-slate-900">
                            {preset.title}
                          </div>
                          <div className="truncate text-[11px] text-slate-500">
                            {preset.subtitle}
                          </div>
                        </div>
                      </div>
                      {selected && (
                        <Check
                          className="h-4 w-4 shrink-0 text-teal-700"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </GlassCard>

            {/* OCR Quality Gate */}
            <GlassCard className="rounded-2xl p-4 sm:p-5">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-900">
                <Activity className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>فیلتر کیفیت تصویر</span>
              </div>

              <div className="divide-y divide-slate-900/8">
                <div className="flex items-center justify-between gap-4 pb-3.5">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      رد کردن خودکار صفحات تار
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      صفحات ناخوانا یا غیرمرتبط نادیده گرفته شوند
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

                <div className="pt-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <label
                      htmlFor="min-ocr-quality"
                      className="font-semibold text-slate-800"
                    >
                      حداقل امتیاز وضوح
                    </label>
                    <span className="text-teal-800 tabular-nums">
                      {toPersianDigits(settings.minOcrQuality)} / ۱۰۰
                    </span>
                  </div>
                  <div className="mt-2" dir="ltr">
                    <Input
                      id="min-ocr-quality"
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

          {/* Left Detail Pane: Active OCR Engine Settings */}
          <GlassCard className="rounded-2xl p-5 sm:p-6 lg:col-span-8">
            <div className="flex flex-col gap-3 border-b border-slate-900/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  {renderOcrEngineIcon(activeOcrPreset.mode)}
                  <span>{activeOcrPreset.title}</span>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  {activeOcrPreset.description}
                </p>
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
                className="shrink-0 self-start whitespace-nowrap sm:self-auto"
              >
                {ocrTesting ? 'در حال تست...' : 'تست موتور OCR'}
              </Button>
            </div>

            {settings.ocrEngine === 'azure_doc_intel' && (
              <div className="mt-5 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <ShieldCheck
                      className={`h-4 w-4 shrink-0 ${
                        envStatus?.azureKeyConfigured
                          ? 'text-emerald-600'
                          : 'text-amber-600'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="text-slate-600">
                      متغیر کلید سرور ({settings.azureDocKeyEnvVar}):
                    </span>
                    <span
                      className={`font-bold ${
                        envStatus?.azureKeyConfigured
                          ? 'text-emerald-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {envStatus?.azureKeyConfigured
                        ? 'تنظیم‌شده'
                        : 'تنظیم‌نشده روی سرور'}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    خروجی Markdown برای جداول آزمایش
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                      نام متغیر محیطی کلید روی سرور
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
                      className="mt-1.5 h-[44px] w-full rounded-[14px] border border-white/80 bg-white/75 px-3 text-xs font-medium text-slate-800 outline-none focus:ring-2 focus:ring-teal-600"
                    >
                      <option value="prebuilt-layout">
                        prebuilt-layout (جداول + متن)
                      </option>
                      <option value="prebuilt-read">
                        prebuilt-read (فقط متن)
                      </option>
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
                      className="mt-1.5 h-[44px] w-full rounded-[14px] border border-white/80 bg-white/75 px-3 text-xs font-medium text-slate-800 outline-none focus:ring-2 focus:ring-teal-600"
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
              <div className="mt-5 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <ShieldCheck
                      className={`h-4 w-4 shrink-0 ${
                        envStatus?.googleVisionKeyConfigured
                          ? 'text-emerald-600'
                          : 'text-amber-600'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="text-slate-600">
                      متغیر کلید سرور ({settings.googleVisionKeyEnvVar}):
                    </span>
                    <span
                      className={`font-bold ${
                        envStatus?.googleVisionKeyConfigured
                          ? 'text-emerald-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {envStatus?.googleVisionKeyConfigured
                        ? 'تنظیم‌شده'
                        : 'تنظیم‌نشده روی سرور'}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    مناسب برگه‌های دوزبانه با مهر یا نور کم
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="gvision-endpoint"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      آدرس Endpoint سرویس Google Vision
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
                      نام متغیر محیطی کلید روی سرور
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
                      className="mt-1.5 h-[44px] w-full rounded-[14px] border border-white/80 bg-white/75 px-3 text-xs font-medium text-slate-800 outline-none focus:ring-2 focus:ring-teal-600"
                    >
                      <option value="DOCUMENT_TEXT_DETECTION">
                        DOCUMENT_TEXT_DETECTION (پیشنهادی)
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

                <div className="flex items-center justify-between gap-4 border-t border-slate-900/10 pt-4">
                  <div>
                    <div className="text-xs font-bold text-slate-900">
                      بازسازی هوشمند ردیف‌ها و ستون‌های جدول (Y/X Alignment)
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      کلمات هم‌سطح را با جداکننده «|» مرتب می‌کند تا ستون‌های آزمایش جابه‌جا نشوند.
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
              <div className="mt-5 space-y-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="text-xs font-bold text-slate-900">
                      انتخاب هسته OCR محلی
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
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
                          '--lg-tab-width': '114px',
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

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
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

                  <div>
                    <label
                      htmlFor="local-ocr-key-env"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      متغیر محیطی توکن سرویس (اختیاری)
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
                </div>

                <div className="divide-y divide-slate-900/8 border-t border-slate-900/10">
                  <div className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        استفاده از GPU (CUDA)
                      </div>
                      <p className="text-[11px] text-slate-500">
                        در صورت نصب کارت گرافیک روی سرور OCR فعال کنید.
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

                  <div className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        تشخیص جدول (PP-Structure)
                      </div>
                      <p className="text-[11px] text-slate-500">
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

                  <div className="flex items-center justify-between gap-4 pt-3">
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        مرتب‌سازی سطر و ستون بر اساس مختصات
                      </div>
                      <p className="text-[11px] text-slate-500">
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
              <div className="mt-5 space-y-5">
                <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="vision-ocr-model-quick"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      نام مدل بینایی استخراج تصویر (Vision / OCR Model)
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

                  <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-900/10 bg-white/45 px-3.5 py-2.5 text-xs">
                    <span className="text-slate-600">
                      سرویس فعال:{' '}
                      <strong className="text-slate-900">
                        {activeProviderPreset.title}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('llm')}
                      className="font-semibold text-teal-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                    >
                      تنظیمات API ←
                    </button>
                  </div>
                </div>

                <p className="border-t border-slate-900/10 pt-4 text-xs leading-relaxed text-slate-600">
                  در این حالت تصاویر برگه‌ها مستقیماً به مدل بینایی مشخص‌شده ارسال می‌شوند و نیازی به کلید مجزای Azure یا Google Vision نیست.
                </p>
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* TAB 2: LLM PROVIDER & API */}
      {activeTab === 'llm' && (
        <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Right Rail: Provider Selector + Runtime Parameters */}
          <div className="space-y-5 lg:col-span-4">
            <GlassCard className="rounded-2xl p-4 sm:p-5">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-900">
                <Server className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>سرویس‌دهنده مدل (LLM)</span>
              </div>

              <div
                role="radiogroup"
                aria-label="انتخاب سرویس‌دهنده هوش مصنوعی"
                className="space-y-1.5"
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
                      className={`flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-right transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        selected
                          ? 'bg-white/95 text-slate-900 shadow-[0_2px_10px_rgba(15,118,110,0.10)] ring-1 ring-teal-700/25'
                          : 'text-slate-700 hover:bg-white/55'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="shrink-0">
                          {renderProviderIcon(preset.mode)}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-slate-900">
                            {preset.title}
                          </div>
                          <div className="truncate text-[11px] text-slate-500">
                            {preset.subtitle}
                          </div>
                        </div>
                      </div>
                      {selected && (
                        <Check
                          className="h-4 w-4 shrink-0 text-teal-700"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </GlassCard>

            <GlassCard className="rounded-2xl p-4 sm:p-5">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-900">
                <Activity className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>پارامترهای تولید پاسخ</span>
              </div>

              <div className="space-y-4">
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
            </GlassCard>
          </div>

          {/* Left Detail Pane: Endpoint, Models & Server Key */}
          <GlassCard className="rounded-2xl p-5 sm:p-6 lg:col-span-8">
            <div className="flex flex-col gap-3 border-b border-slate-900/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  {renderProviderIcon(activeProviderPreset.mode)}
                  <span>پیکربندی {activeProviderPreset.title}</span>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  {activeProviderPreset.subtitle}
                </p>
              </div>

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
                className="shrink-0 self-start whitespace-nowrap sm:self-auto"
              >
                {testing ? 'در حال تست...' : 'تست اتصال سرور'}
              </Button>
            </div>

            <div className="mt-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <ShieldCheck
                    className={`h-4 w-4 shrink-0 ${
                      activeKeyReady ? 'text-emerald-600' : 'text-amber-600'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-slate-600">
                    متغیر کلید سرور ({settings.apiKeyEnvVar || 'LLM_API_KEY'}):
                  </span>
                  <span
                    className={`font-bold ${
                      activeKeyReady ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {activeKeyReady
                      ? 'تنظیم‌شده'
                      : settings.provider === 'openai_compatible'
                        ? 'اختیاری برای سرور محلی'
                        : 'تنظیم‌نشده روی سرور'}
                  </span>
                </div>
                <span className="text-[11px] text-slate-500">
                  کلیدها فقط در محیط سرور نگهداری می‌شوند.
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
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

                <div>
                  <label
                    htmlFor="llm-ocr-model"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    مدل بینایی (برای حالت Vision LLM)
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

                <div className="sm:col-span-2">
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
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    مقدار کلید به‌صورت مستقیم از همین متغیر محیطی در سمت سرور خوانده می‌شود و در مرورگر ذخیره نخواهد شد.
                  </p>
                </div>
              </div>
            </div>
          </GlassCard>
        </div>
      )}

      {/* TAB 3: PROMPTS */}
      {activeTab === 'prompt' && (
        <div className="mt-6">
          <GlassCard className="rounded-2xl p-5 sm:p-6">
            <div className="flex flex-col gap-4 border-b border-slate-900/10 pb-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <FileCode2 className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <span>
                    {promptTarget === 'trisomy'
                      ? 'پرامپت استخراج گزارش غربالگری تریزومی و بارداری (NT / کواد مارکر / NIPT)'
                      : 'پرامپت تحلیل آزمایش‌های عمومی'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  {promptTarget === 'trisomy'
                    ? 'صرفاً مقادیر و ریسک درج‌شده در برگه را استخراج می‌کند؛ امتیازدهی نهایی در سرور انجام می‌شود.'
                    : 'برای تفسیر بالینی آزمایش‌های عمومی و دسته‌بندی سیستم‌های بدن استفاده می‌شود.'}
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
                        '--lg-tab-width': '136px',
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

            {/* Compact Variables Toolbar + Collapsible Schema Reference */}
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="ml-1 font-semibold text-slate-600">
                  درج متغیر:
                </span>
                {(promptTarget === 'trisomy'
                  ? TRISOMY_PROMPT_PLACEHOLDERS
                  : GENERAL_PROMPT_PLACEHOLDERS
                ).map((item) => (
                  <button
                    key={item.token}
                    type="button"
                    onClick={() => insertPlaceholder(item.token)}
                    title={item.label}
                    className="rounded-lg border border-slate-900/10 bg-white/75 px-2 py-1 text-[11px] font-medium text-teal-900 transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    <span dir="ltr" className="font-bold">
                      {item.token}
                    </span>
                    <span className="mr-1 text-slate-500">({item.label})</span>
                  </button>
                ))}
              </div>

              <button
                type="button"
                aria-expanded={showSchemaHint}
                onClick={() => setShowSchemaHint((prev) => !prev)}
                className="flex shrink-0 items-center gap-1 self-start text-xs font-semibold text-slate-600 hover:text-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 sm:self-auto"
              >
                <span>فیلدهای خروجی JSON</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-150 ${
                    showSchemaHint ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
            </div>

            {showSchemaHint && (
              <div className="mt-2.5 border-t border-slate-900/10 pt-2.5 text-[11px] leading-relaxed text-slate-600">
                <span className="font-semibold text-slate-800">
                  فیلدهای متصل به رابط کاربری:{' '}
                </span>
                <span dir="ltr" className="text-teal-800">
                  {promptTarget === 'trisomy'
                    ? 'is_cfdna_report, fetal_fraction_percent, fetal_sex, main_results[], additional_results[], unreadable_fields[], notes[], test_type, test_categories[], summary_fa, possible_reasons[]'
                    : 'suggested_category, test_categories[], clinical_significance, reference_min, reference_max, tags (۵ سطحی)'}
                </span>
              </div>
            )}

            <div className="lab-glass-well mt-3 rounded-2xl p-3">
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
                rows={19}
                spellCheck={false}
                className="w-full resize-y bg-transparent p-2 text-xs leading-relaxed text-slate-800 outline-none"
              />
            </div>
          </GlassCard>
        </div>
      )}
    </section>
  );
}
