import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Button, Input, Switch } from 'glisse';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  Eye,
  FlaskConical,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  ScanText,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  UserPlus,
  Wifi,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { GlassCard } from './GlassCard';
import type {
  AuthSessionResponse,
  AuthStatusResponse,
  LlmProviderMode,
  LlmSettings,
  OcrEngineMode,
  OcrModelDownloadStatus,
  ServerEnvStatus,
  SettingsResponse,
  SetupStatusResponse,
  TestConnectionResponse,
  TorchInstallStatus,
  UserPublic,
} from '../types/lab';
import { apiFetch, setApiAuthToken } from '../utils/apiClient';
import { toPersianDigits } from '../utils/formatters';

interface SetupWizardScreenProps {
  user: UserPublic | null;
  authStatus?: AuthStatusResponse;
  initialSetupStatus?: SetupStatusResponse | null;
  mode?: 'onboarding' | 'reconfigure';
  onOperatorAuthenticated?: (token: string, user: UserPublic) => Promise<void> | void;
  onRefreshAuthStatus?: () => Promise<void>;
  onCompleted: (updatedSettings: LlmSettings) => void;
  onLogout?: () => void;
  onCancel?: () => void;
}

type StepKey = 'check' | 'operator' | 'ocr' | 'llm' | 'finish';

const ALL_STEP_DEFS: Record<StepKey, { title: string; subtitle: string }> = {
  check: { title: 'بررسی سرور', subtitle: 'وضعیت اولیه سامانه' },
  operator: { title: 'حساب اپراتور', subtitle: 'ایجاد یا ورود مدیر' },
  ocr: { title: 'مدل OCR', subtitle: 'دانلود Granite Docling V2' },
  llm: { title: 'مدل تحلیل', subtitle: 'اتصال به سرویس LLM' },
  finish: { title: 'پایان راه‌اندازی', subtitle: 'تنظیمات بالینی و ذخیره' },
};

const OCR_OPTIONS: Array<{
  mode: OcrEngineMode;
  title: string;
  subtitle: string;
  recommended?: boolean;
}> = [
  {
    mode: 'paddle_easy_ocr',
    title: 'Granite Docling V2 (500M)',
    subtitle: 'پیش‌فرض · محلی روی سرور با خروجی Markdown ساختاریافته',
    recommended: true,
  },
  {
    mode: 'vision_llm',
    title: 'مدل بینایی (Vision LLM)',
    subtitle: 'استفاده از مدل چندوجهی ابری یا محلی بدون نیاز به سرویس OCR مجزا',
  },
  {
    mode: 'azure_doc_intel',
    title: 'Azure Document Intelligence',
    subtitle: 'سرویس ابری مایکروسافت برای تشخیص دقیق جدول‌های آزمایش',
  },
  {
    mode: 'google_vision',
    title: 'Google Cloud Vision',
    subtitle: 'خوانش دوزبانه فارسی و انگلیسی با دقت بالا',
  },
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
    mode: 'openai_compatible',
    title: 'سرور محلی / اختصاصی',
    subtitle: 'vLLM، Ollama، LiteLLM یا سازگار با OpenAI',
    defaultBaseUrl: 'http://localhost:20128/v1',
    defaultModel: 'nmotron-opencode',
    defaultEnvVar: 'LLM_API_KEY',
  },
  {
    mode: 'openai',
    title: 'OpenAI API',
    subtitle: 'سرویس رسمی OpenAI و مدل‌های GPT-4o',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    defaultEnvVar: 'OPENAI_API_KEY',
  },
  {
    mode: 'openrouter',
    title: 'OpenRouter',
    subtitle: 'دسترسی یکپارچه به مدل‌های متنوع ابری',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    defaultEnvVar: 'OPENROUTER_API_KEY',
  },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '۰ بایت';
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  if (bytes >= gb) return `${toPersianDigits((bytes / gb).toFixed(2))} GB`;
  if (bytes >= mb) return `${toPersianDigits((bytes / mb).toFixed(1))} MB`;
  if (bytes >= kb) return `${toPersianDigits(Math.round(bytes / kb))} KB`;
  return `${toPersianDigits(Math.round(bytes))} B`;
}

function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '';
  return `${formatBytes(bps)}/s`;
}

function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `حدود ${toPersianDigits(Math.ceil(seconds))} ثانیه`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  if (secs === 0) return `حدود ${toPersianDigits(mins)} دقیقه`;
  return `حدود ${toPersianDigits(mins)} دقیقه و ${toPersianDigits(secs)} ثانیه`;
}

function renderOcrIcon(mode: OcrEngineMode) {
  switch (mode) {
    case 'azure_doc_intel':
      return <Cloud className="h-4 w-4 text-teal-700" strokeWidth={1.5} aria-hidden="true" />;
    case 'google_vision':
      return <Eye className="h-4 w-4 text-teal-700" strokeWidth={1.5} aria-hidden="true" />;
    case 'paddle_easy_ocr':
      return <HardDrive className="h-4 w-4 text-teal-700" strokeWidth={1.5} aria-hidden="true" />;
    default:
      return <Cpu className="h-4 w-4 text-teal-700" strokeWidth={1.5} aria-hidden="true" />;
  }
}

function renderProviderIcon(mode: LlmProviderMode) {
  switch (mode) {
    case 'openai':
      return <Cloud className="h-4 w-4 text-teal-700" strokeWidth={1.5} aria-hidden="true" />;
    case 'openrouter':
      return <Globe className="h-4 w-4 text-teal-700" strokeWidth={1.5} aria-hidden="true" />;
    default:
      return <Server className="h-4 w-4 text-teal-700" strokeWidth={1.5} aria-hidden="true" />;
  }
}

export function SetupWizardScreen({
  user,
  authStatus,
  initialSetupStatus,
  mode = 'onboarding',
  onOperatorAuthenticated,
  onRefreshAuthStatus,
  onCompleted,
  onLogout,
  onCancel,
}: SetupWizardScreenProps) {
  const stepOrder = useMemo<StepKey[]>(
    () =>
      mode === 'onboarding'
        ? ['check', 'operator', 'ocr', 'llm', 'finish']
        : ['check', 'ocr', 'llm', 'finish'],
    [mode]
  );

  const [stepKey, setStepKey] = useState<StepKey>('check');
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [saving, setSaving] = useState(false);

  const isOperatorReady = user?.role === 'operator';
  const needsBootstrap = Boolean(
    authStatus?.needsOperatorBootstrap ?? initialSetupStatus?.needsOperatorBootstrap
  );

  // Operator creation / sign-in form state
  const [opFullName, setOpFullName] = useState('');
  const [opUsername, setOpUsername] = useState(
    authStatus?.defaultOperatorUsername || 'root'
  );
  const [opPassword, setOpPassword] = useState('');
  const [opPasswordConfirm, setOpPasswordConfirm] = useState('');
  const [opSubmitting, setOpSubmitting] = useState(false);
  const [opError, setOpError] = useState<string | null>(null);

  const [envStatus, setEnvStatus] = useState<ServerEnvStatus | null>(
    initialSetupStatus?.envStatus ?? null
  );

  // Editable wizard configuration fields
  const [ocrEngine, setOcrEngine] = useState<OcrEngineMode>('paddle_easy_ocr');
  const [localOcrUrl, setLocalOcrUrl] = useState(
    initialSetupStatus?.settingsSummary?.localOcrUrl || 'http://localhost:8866/ocr'
  );
  const [localOcrUseGpu, setLocalOcrUseGpu] = useState(
    initialSetupStatus?.settingsSummary?.localOcrUseGpu ?? false
  );
  const [localOcrKeyEnvVar, setLocalOcrKeyEnvVar] = useState(
    initialSetupStatus?.settingsSummary?.localOcrKeyEnvVar || 'LOCAL_OCR_API_KEY'
  );

  const [azureDocEndpoint, setAzureDocEndpoint] = useState(
    initialSetupStatus?.settingsSummary?.azureDocEndpoint || ''
  );
  const [azureDocKeyEnvVar, setAzureDocKeyEnvVar] = useState(
    initialSetupStatus?.settingsSummary?.azureDocKeyEnvVar ||
      'AZURE_DOCUMENT_INTELLIGENCE_KEY'
  );
  const [googleVisionEndpoint, setGoogleVisionEndpoint] = useState(
    initialSetupStatus?.settingsSummary?.googleVisionEndpoint ||
      'https://vision.googleapis.com/v1/images:annotate'
  );
  const [googleVisionKeyEnvVar, setGoogleVisionKeyEnvVar] = useState(
    initialSetupStatus?.settingsSummary?.googleVisionKeyEnvVar ||
      'GOOGLE_CLOUD_VISION_API_KEY'
  );

  const [provider, setProvider] = useState<LlmProviderMode>(
    initialSetupStatus?.settingsSummary?.provider || 'openai_compatible'
  );
  const [llmBaseUrl, setLlmBaseUrl] = useState(
    initialSetupStatus?.settingsSummary?.llmBaseUrl || 'http://localhost:20128/v1'
  );
  const [llmModel, setLlmModel] = useState(
    initialSetupStatus?.settingsSummary?.llmModel || 'nmotron-opencode'
  );
  const [ocrModel, setOcrModel] = useState(
    initialSetupStatus?.settingsSummary?.ocrModel || 'nmotron-opencode'
  );
  const [apiKeyEnvVar, setApiKeyEnvVar] = useState(
    initialSetupStatus?.settingsSummary?.apiKeyEnvVar || 'LLM_API_KEY'
  );

  const [skipBlurryPages, setSkipBlurryPages] = useState(
    initialSetupStatus?.settingsSummary?.skipBlurryPages ?? true
  );
  const [minOcrQuality, setMinOcrQuality] = useState(
    initialSetupStatus?.settingsSummary?.minOcrQuality ?? 30
  );
  const [trisomyHighRiskCutoff, setTrisomyHighRiskCutoff] = useState(
    initialSetupStatus?.settingsSummary?.trisomyHighRiskCutoff ?? 100
  );

  // Model download & service check state
  const [modelStatus, setModelStatus] = useState<OcrModelDownloadStatus | null>(null);
  const [checkingModel, setCheckingModel] = useState(false);
  const [startingDownload, setStartingDownload] = useState(false);

  // PyTorch GPU install sub-step state
  const [torchStatus, setTorchStatus] = useState<TorchInstallStatus | null>(null);
  const [startingTorchInstall, setStartingTorchInstall] = useState(false);

  // LLM connection test state
  const [testingLlm, setTestingLlm] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<TestConnectionResponse | null>(
    null
  );

  const pollTimerRef = useRef<number | null>(null);
  const torchPollRef = useRef<number | null>(null);
  const prevModelPhaseRef = useRef<string | null>(null);
  const prevTorchPhaseRef = useRef<string | null>(null);

  // Load current settings from server once an operator session is available
  useEffect(() => {
    if (!isOperatorReady) return;
    let active = true;
    setLoadingConfig(true);
    const loadSettings = async () => {
      try {
        const res = await apiFetch('/api/settings/');
        if (!res.ok) return;
        const data = (await res.json()) as SettingsResponse;
        if (!active) return;
        const s = data.settings;
        setEnvStatus(data.envStatus);
        // Default OCR engine is granite_docling_v2_500m (paddle_easy_ocr) when unconfigured
        setOcrEngine(s.setupCompleted ? s.ocrEngine : 'paddle_easy_ocr');
        setLocalOcrUrl(s.localOcrUrl || 'http://localhost:8866/ocr');
        setLocalOcrUseGpu(s.localOcrUseGpu);
        setLocalOcrKeyEnvVar(s.localOcrKeyEnvVar || 'LOCAL_OCR_API_KEY');
        setAzureDocEndpoint(s.azureDocEndpoint || '');
        setAzureDocKeyEnvVar(
          s.azureDocKeyEnvVar || 'AZURE_DOCUMENT_INTELLIGENCE_KEY'
        );
        setGoogleVisionEndpoint(
          s.googleVisionEndpoint || 'https://vision.googleapis.com/v1/images:annotate'
        );
        setGoogleVisionKeyEnvVar(
          s.googleVisionKeyEnvVar || 'GOOGLE_CLOUD_VISION_API_KEY'
        );
        setProvider(s.provider);
        setLlmBaseUrl(s.llmBaseUrl);
        setLlmModel(s.llmModel);
        setOcrModel(s.ocrModel);
        setApiKeyEnvVar(s.apiKeyEnvVar);
        setSkipBlurryPages(s.skipBlurryPages);
        setMinOcrQuality(s.minOcrQuality);
        setTrisomyHighRiskCutoff(s.trisomyHighRiskCutoff || 100);
      } finally {
        if (active) setLoadingConfig(false);
      }
    };
    void loadSettings();
    return () => {
      active = false;
    };
  }, [isOperatorReady]);

  const checkOcrModelStatus = useCallback(
    async (silent = false, overrideUrl?: string, overrideKeyEnv?: string) => {
      if (!isOperatorReady) return null;
      if (!silent) setCheckingModel(true);
      try {
        const res = await apiFetch('/api/setup/ocr-model/status/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            localOcrUrl: (overrideUrl ?? localOcrUrl).trim(),
            localOcrKeyEnvVar: (overrideKeyEnv ?? localOcrKeyEnvVar).trim(),
          }),
        });
        const data = (await res.json()) as OcrModelDownloadStatus & { error?: string };
        if (!res.ok) {
          if (!silent) {
            toast.error(data.error || 'خطا در بررسی وضعیت سرویس OCR');
          }
          return null;
        }
        setModelStatus(data);
        if (data.torchInstall) {
          setTorchStatus(data.torchInstall);
          prevTorchPhaseRef.current = data.torchInstall.status;
        }
        if (!data.gpuHardwareAvailable && !data.cudaAvailable) {
          setLocalOcrUseGpu(false);
        }
        const prevPhase = prevModelPhaseRef.current;
        prevModelPhaseRef.current = data.status;
        if (
          prevPhase &&
          (prevPhase === 'checking' ||
            prevPhase === 'downloading' ||
            prevPhase === 'loading') &&
          data.status === 'ready'
        ) {
          toast.success('مدل Granite Docling V2 (500M) با موفقیت دانلود و آماده استفاده شد.');
        } else if (
          prevPhase &&
          (prevPhase === 'downloading' || prevPhase === 'loading') &&
          data.status === 'error'
        ) {
          toast.error(data.error || 'دانلود مدل OCR با خطا مواجه شد.');
        }
        return data;
      } catch {
        if (!silent) {
          toast.error('خطا در ارتباط با سرور برای بررسی وضعیت مدل OCR.');
        }
        return null;
      } finally {
        if (!silent) setCheckingModel(false);
      }
    },
    [isOperatorReady, localOcrUrl, localOcrKeyEnvVar]
  );

  const checkTorchInstallStatus = useCallback(async () => {
    if (!isOperatorReady) return null;
    try {
      const res = await apiFetch('/api/setup/ocr-torch/status/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          localOcrUrl: localOcrUrl.trim(),
          localOcrKeyEnvVar: localOcrKeyEnvVar.trim(),
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as TorchInstallStatus;
      setTorchStatus(data);
      const prev = prevTorchPhaseRef.current;
      prevTorchPhaseRef.current = data.status;
      if (
        prev &&
        (prev === 'checking' || prev === 'downloading' || prev === 'installing') &&
        data.status === 'ready'
      ) {
        if (data.restartRequired) {
          toast.info('نسخه GPU PyTorch نصب شد. برای فعال‌سازی CUDA سرویس ocr-service را ری‌استارت کنید.');
        } else {
          toast.success('نسخه GPU PyTorch با موفقیت نصب و آماده استفاده شد.');
        }
        void checkOcrModelStatus(true);
      } else if (
        prev &&
        (prev === 'checking' || prev === 'downloading' || prev === 'installing') &&
        data.status === 'error'
      ) {
        toast.error(data.error || 'نصب نسخه GPU PyTorch با خطا مواجه شد.');
      }
      return data;
    } catch {
      return null;
    }
  }, [isOperatorReady, localOcrUrl, localOcrKeyEnvVar, checkOcrModelStatus]);

  const handleInstallTorchGpu = useCallback(async () => {
    setStartingTorchInstall(true);
    try {
      const res = await apiFetch('/api/setup/ocr-torch/install/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          localOcrUrl: localOcrUrl.trim(),
          localOcrKeyEnvVar: localOcrKeyEnvVar.trim(),
          variant: 'cu124',
        }),
      });
      const data = (await res.json()) as TorchInstallStatus & { error?: string };
      if (data && typeof data.status === 'string') {
        setTorchStatus(data);
        prevTorchPhaseRef.current = data.status;
      }
      if (!res.ok) {
        toast.error(
          data.error || 'شروع نصب نسخه GPU PyTorch با خطا مواجه شد.'
        );
        return;
      }
      toast.info('دانلود و نصب نسخه GPU PyTorch آغاز شد...');
    } catch {
      toast.error('خطا در ارسال درخواست نصب PyTorch GPU به سرور.');
    } finally {
      setStartingTorchInstall(false);
    }
  }, [localOcrUrl, localOcrKeyEnvVar]);

  // Run initial OCR service check after operator is authenticated and config loads
  useEffect(() => {
    if (isOperatorReady && !loadingConfig) {
      void checkOcrModelStatus(true);
    }
  }, [isOperatorReady, loadingConfig, checkOcrModelStatus]);

  // Real-time polling while downloading / checking / loading model
  const isModelActive =
    modelStatus?.status === 'checking' ||
    modelStatus?.status === 'downloading' ||
    modelStatus?.status === 'loading';

  // Real-time polling while installing CUDA PyTorch
  const isTorchInstalling =
    torchStatus?.status === 'checking' ||
    torchStatus?.status === 'downloading' ||
    torchStatus?.status === 'installing';

  useEffect(() => {
    if (!isModelActive) {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      return;
    }

    pollTimerRef.current = window.setInterval(() => {
      void checkOcrModelStatus(true);
    }, 1500);

    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [isModelActive, checkOcrModelStatus]);

  useEffect(() => {
    if (!isTorchInstalling) {
      if (torchPollRef.current !== null) {
        window.clearInterval(torchPollRef.current);
        torchPollRef.current = null;
      }
      return;
    }

    torchPollRef.current = window.setInterval(() => {
      void checkTorchInstallStatus();
    }, 1500);

    return () => {
      if (torchPollRef.current !== null) {
        window.clearInterval(torchPollRef.current);
        torchPollRef.current = null;
      }
    };
  }, [isTorchInstalling, checkTorchInstallStatus]);

  const handleToggleGpu = (checked: boolean) => {
    setLocalOcrUseGpu(checked);
    if (
      checked &&
      modelStatus?.gpuHardwareAvailable &&
      !modelStatus?.cudaAvailable &&
      !isTorchInstalling &&
      !startingTorchInstall &&
      !torchStatus?.restartRequired
    ) {
      void handleInstallTorchGpu();
    }
  };

  const handleStartDownload = async () => {
    setStartingDownload(true);
    try {
      const res = await apiFetch('/api/setup/ocr-model/download/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          localOcrUrl: localOcrUrl.trim(),
          localOcrKeyEnvVar: localOcrKeyEnvVar.trim(),
          warmup: true,
          useGpu: localOcrUseGpu,
        }),
      });
      const data = (await res.json()) as OcrModelDownloadStatus & { error?: string };
      if (data && typeof data.status === 'string') {
        setModelStatus(data);
        prevModelPhaseRef.current = data.status;
      }
      if (!res.ok) {
        toast.error(
          data.error ||
            'سرویس OCR محلی در دسترس نیست. لطفاً ابتدا کانتینر ocr-service را اجرا کنید.'
        );
        return;
      }
      toast.info('دانلود و آماده‌سازی مدل Granite Docling V2 (500M) آغاز شد.');
    } catch {
      toast.error('خطا در ارسال درخواست دانلود مدل به سرور.');
    } finally {
      setStartingDownload(false);
    }
  };

  const handleSelectProviderPreset = (preset: (typeof PROVIDER_PRESETS)[number]) => {
    setProvider(preset.mode);
    const isKnownUrl =
      !llmBaseUrl || PROVIDER_PRESETS.some((p) => p.defaultBaseUrl === llmBaseUrl);
    const isKnownModel =
      !llmModel || PROVIDER_PRESETS.some((p) => p.defaultModel === llmModel);
    const isKnownOcr =
      !ocrModel || PROVIDER_PRESETS.some((p) => p.defaultModel === ocrModel);
    const isKnownEnv =
      !apiKeyEnvVar || PROVIDER_PRESETS.some((p) => p.defaultEnvVar === apiKeyEnvVar);

    if (isKnownUrl) setLlmBaseUrl(preset.defaultBaseUrl);
    if (isKnownModel) setLlmModel(preset.defaultModel);
    if (isKnownOcr) setOcrModel(preset.defaultModel);
    if (isKnownEnv) setApiKeyEnvVar(preset.defaultEnvVar);
    setLlmTestResult(null);
  };

  const handleTestLlm = async () => {
    setTestingLlm(true);
    setLlmTestResult(null);
    try {
      const res = await apiFetch('/api/settings/test/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          llmBaseUrl: llmBaseUrl.trim(),
          llmModel: llmModel.trim(),
          apiKeyEnvVar: apiKeyEnvVar.trim(),
        }),
      });
      const data = (await res.json()) as TestConnectionResponse;
      setLlmTestResult(data);
      if (data.ok) {
        toast.success(data.message);
      } else {
        toast.error(data.message);
      }
    } catch {
      toast.error('خطا در تست اتصال به سرور مدل.');
    } finally {
      setTestingLlm(false);
    }
  };

  const handleCompleteSetup = async () => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/setup/complete/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ocrEngine,
          localOcrEngine: 'granite_docling_v2_500m',
          localOcrUrl: localOcrUrl.trim(),
          localOcrUseGpu,
          localOcrKeyEnvVar: localOcrKeyEnvVar.trim().toUpperCase(),
          azureDocEndpoint: azureDocEndpoint.trim(),
          azureDocKeyEnvVar: azureDocKeyEnvVar.trim().toUpperCase(),
          googleVisionEndpoint: googleVisionEndpoint.trim(),
          googleVisionKeyEnvVar: googleVisionKeyEnvVar.trim().toUpperCase(),
          provider,
          llmBaseUrl: llmBaseUrl.trim(),
          llmModel: llmModel.trim(),
          ocrModel: ocrModel.trim() || llmModel.trim(),
          apiKeyEnvVar: apiKeyEnvVar.trim().toUpperCase(),
          skipBlurryPages,
          minOcrQuality: Number.isFinite(minOcrQuality) ? minOcrQuality : 30,
          trisomyHighRiskCutoff: Number.isFinite(trisomyHighRiskCutoff)
            ? trisomyHighRiskCutoff
            : 100,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        settings?: LlmSettings;
        error?: string;
      };
      if (!res.ok || !data.settings) {
        throw new Error(data.error || 'تکمیل راه‌اندازی اولیه با خطا مواجه شد.');
      }
      toast.success('راه‌اندازی سرور با موفقیت تکمیل شد.');
      onCompleted(data.settings);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات راه‌اندازی.'
      );
    } finally {
      setSaving(false);
    }
  };

  const selectedOcrOption = useMemo(
    () => OCR_OPTIONS.find((o) => o.mode === ocrEngine) ?? OCR_OPTIONS[0],
    [ocrEngine]
  );

  const activeProviderPreset = useMemo(
    () => PROVIDER_PRESETS.find((p) => p.mode === provider) ?? PROVIDER_PRESETS[0],
    [provider]
  );

  const handleOperatorSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setOpError(null);

    const normalizedUser = opUsername.trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,}$/.test(normalizedUser)) {
      setOpError('نام کاربری باید حداقل ۳ کاراکتر انگلیسی، عدد یا . _ - باشد.');
      return;
    }

    if (needsBootstrap) {
      if (opFullName.trim().length < 2) {
        setOpError('نام و نام خانوادگی اپراتور را وارد کنید.');
        return;
      }
      if (opPassword.length < 8) {
        setOpError('رمز عبور اپراتور باید حداقل ۸ کاراکتر باشد.');
        return;
      }
      if (opPassword !== opPasswordConfirm) {
        setOpError('رمز عبور و تکرار آن یکسان نیستند.');
        return;
      }
    } else if (!opPassword) {
      setOpError('رمز عبور اپراتور را وارد کنید.');
      return;
    }

    setOpSubmitting(true);
    try {
      const endpoint = needsBootstrap
        ? '/api/auth/bootstrap-operator/'
        : '/api/auth/login/';
      const payload = needsBootstrap
        ? {
            username: normalizedUser,
            fullName: opFullName.trim(),
            password: opPassword,
          }
        : {
            username: normalizedUser,
            password: opPassword,
            expectedRole: 'operator',
          };

      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'خطا در احراز هویت اپراتور.');
      }

      const session = data as AuthSessionResponse;
      setApiAuthToken(session.token);
      if (onRefreshAuthStatus) {
        await onRefreshAuthStatus();
      }
      if (onOperatorAuthenticated) {
        await onOperatorAuthenticated(session.token, session.user);
      }
      setOpPassword('');
      setOpPasswordConfirm('');
      toast.success(
        needsBootstrap
          ? 'حساب اپراتور کلینیک با موفقیت ساخته شد.'
          : `خوش آمدید، ${session.user.fullName}`
      );
      setStepKey('ocr');
    } catch (err) {
      setOpError(
        err instanceof Error ? err.message : 'خطا در ارتباط با سرور.'
      );
    } finally {
      setOpSubmitting(false);
    }
  };

  const progressPct = modelStatus?.progress ?? 0;
  const isModelReady = modelStatus?.status === 'ready' || Boolean(modelStatus?.cachedOnDisk);

  const stepIndex = Math.max(0, stepOrder.indexOf(stepKey));
  const isFirstStep = stepIndex === 0;
  const isLastStep = stepIndex === stepOrder.length - 1;
  const displayStepNumber = toPersianDigits(stepIndex + 1);

  const goNext = () => {
    const nextKey = stepOrder[stepIndex + 1];
    if (nextKey) setStepKey(nextKey);
  };

  const goPrev = () => {
    const prevKey = stepOrder[stepIndex - 1];
    if (prevKey) setStepKey(prevKey);
  };

  if (loadingConfig && isOperatorReady) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-8 text-sm text-slate-600">
        <Loader2 className="mb-3 h-6 w-6 animate-spin text-teal-700" aria-hidden="true" />
        <span>در حال بارگذاری وضعیت راه‌اندازی سرور...</span>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-1 flex-col px-4 py-6 sm:px-6 sm:py-8">
      {/* Header */}
      <header className="mb-6 flex flex-col gap-4 border-b border-slate-900/10 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-[0_8px_20px_rgba(15,118,110,0.28)]">
            <FlaskConical className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
              {mode === 'onboarding'
                ? 'راه‌اندازی اولیه سرور لب‌پاک'
                : 'پیکربندی و مدیریت مدل OCR سرور'}
            </h1>
            <p className="mt-0.5 text-xs text-slate-600">
              {user ? (
                <>
                  اپراتور فعال: <strong className="text-slate-900">{user.fullName}</strong> ·{' '}
                </>
              ) : (
                'پیکربندی اولیه پیش از ورود کاربران · '
              )}
              موتور پیش‌فرض OCR:{' '}
              <span dir="ltr" className="font-mono text-teal-800">
                granite_docling_v2_500m
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          {onLogout && user && (
            <Button
              variant="glass"
              icon={<LogOut className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />}
              onClick={onLogout}
            >
              خروج
            </Button>
          )}
          {onCancel && (
            <Button variant="glass" onClick={onCancel}>
              بازگشت به سامانه
            </Button>
          )}
        </div>
      </header>

      {/* Stepper */}
      <nav aria-label="مراحل راه‌اندازی" className="mb-6">
        <ol
          className={`grid grid-cols-2 gap-2.5 ${
            stepOrder.length === 5 ? 'sm:grid-cols-5' : 'sm:grid-cols-4'
          }`}
        >
          {stepOrder.map((key, idx) => {
            const def = ALL_STEP_DEFS[key];
            const isCurrent = stepKey === key;
            const isDone =
              idx < stepIndex || (key === 'operator' && isOperatorReady);
            return (
              <li key={key}>
                <button
                  type="button"
                  onClick={() => setStepKey(key)}
                  className={`flex w-full items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                    isCurrent
                      ? 'border-teal-700/35 bg-white/95 text-slate-900 shadow-[0_4px_14px_rgba(15,118,110,0.12)]'
                      : isDone
                        ? 'border-emerald-700/20 bg-emerald-50/75 text-emerald-900 hover:bg-emerald-50'
                        : 'border-white/70 bg-white/50 text-slate-600 hover:bg-white/75'
                  }`}
                >
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ${
                      isCurrent
                        ? 'bg-teal-700 text-white'
                        : isDone
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200/80 text-slate-700'
                    }`}
                  >
                    {isDone && !isCurrent ? (
                      <Check className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                    ) : (
                      toPersianDigits(idx + 1)
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-semibold">
                      {def.title}
                    </span>
                    <span className="hidden truncate text-[11px] text-slate-500 sm:block">
                      {def.subtitle}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {/* Main Step Card */}
      <GlassCard className="flex-1 rounded-2xl p-5 sm:p-7">
        {/* STEP 1: SERVER & ENVIRONMENT CHECK */}
        {stepKey === 'check' && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 border-b border-slate-900/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {displayStepNumber}. بررسی اولیه سرور و پیش‌نیازها
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  {isOperatorReady
                    ? 'وضعیت حساب اپراتور، دسترسی به میکروسرویس OCR و متغیرهای محیطی سرور در زیر نمایش داده شده است.'
                    : 'سرور لب‌پاک هنوز راه‌اندازی نشده است. در مرحله بعد حساب اپراتور کلینیک ساخته می‌شود تا تنظیمات و دانلود مدل OCR انجام گردد.'}
                </p>
              </div>
              {isOperatorReady && (
                <Button
                  variant="glass"
                  disabled={checkingModel}
                  icon={
                    checkingModel ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    )
                  }
                  onClick={() => void checkOcrModelStatus(false)}
                  className="shrink-0 self-start sm:self-auto"
                >
                  بررسی مجدد
                </Button>
              )}
            </div>

            <div className="divide-y divide-slate-900/8 rounded-2xl border border-slate-900/10 bg-white/60">
              <StatusRow
                icon={
                  isOperatorReady ? (
                    <ShieldCheck className="h-4 w-4 text-emerald-600" strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <UserPlus className="h-4 w-4 text-teal-700" strokeWidth={1.5} aria-hidden="true" />
                  )
                }
                title="حساب اپراتور کلینیک"
                detail={
                  isOperatorReady
                    ? `واردشده با نام کاربری ${user?.username}`
                    : needsBootstrap
                      ? 'هنوز هیچ حساب اپراتوری تعریف نشده است (در مرحله بعد ساخته می‌شود)'
                      : 'حساب اپراتور موجود است (برای ادامه در مرحله بعد وارد شوید)'
                }
                badge={
                  isOperatorReady
                    ? 'آماده'
                    : needsBootstrap
                      ? 'نیاز به ساخت'
                      : 'نیاز به ورود'
                }
                tone={isOperatorReady ? 'ok' : 'warn'}
              />
              <StatusRow
                icon={
                  modelStatus?.reachable ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-600" strokeWidth={1.5} aria-hidden="true" />
                  )
                }
                title="میکروسرویس OCR محلی (Granite Docling V2)"
                detail={
                  modelStatus?.reachable
                    ? modelStatus.cudaAvailable
                      ? `در دسترس · شتاب‌دهنده GPU فعال (${modelStatus.cudaDeviceName || 'CUDA'})`
                      : 'در دسترس · اجرا روی پردازنده مرکزی (CPU)'
                    : `عدم دسترسی به ${localOcrUrl}`
                }
                badge={
                  modelStatus?.reachable
                    ? isModelReady
                      ? 'مدل آماده'
                      : 'نیاز به دانلود مدل'
                    : 'آفلاین'
                }
                tone={
                  modelStatus?.reachable
                    ? isModelReady
                      ? 'ok'
                      : 'warn'
                    : 'warn'
                }
              />
              <StatusRow
                icon={<Server className="h-4 w-4 text-teal-700" strokeWidth={1.5} aria-hidden="true" />}
                title="متغیر کلید سرور مدل تحلیل (LLM)"
                detail={`متغیر محیطی: ${envStatus?.activeEnvVarName || apiKeyEnvVar}`}
                badge={envStatus?.customEnvConfigured ? 'تنظیم‌شده' : 'تنظیم‌نشده'}
                tone={envStatus?.customEnvConfigured ? 'ok' : 'neutral'}
              />
              <StatusRow
                icon={<ScanText className="h-4 w-4 text-teal-700" strokeWidth={1.5} aria-hidden="true" />}
                title="توکن سرویس OCR محلی (اختیاری)"
                detail={`متغیر محیطی: ${envStatus?.localOcrEnvVarName || localOcrKeyEnvVar}`}
                badge={envStatus?.localOcrKeyConfigured ? 'تنظیم‌شده' : 'بدون توکن'}
                tone="neutral"
              />
            </div>

            {isOperatorReady && !modelStatus?.reachable && (
              <div className="rounded-xl border border-amber-500/25 bg-amber-50/80 p-4 text-xs leading-relaxed text-amber-950">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" strokeWidth={1.5} aria-hidden="true" />
                  <div className="space-y-2">
                    <p className="font-semibold">
                      سرویس OCR محلی هنوز روی این آدرس در حال اجرا نیست.
                    </p>
                    <p className="text-amber-900/90">
                      در مرحله دانلود مدل می‌توانید آدرس سرویس را اصلاح کنید یا کانتینر Docker آن را اجرا نمایید. همچنین امکان انتخاب موقت Vision LLM یا سرویس‌های ابری هم وجود دارد.
                    </p>
                    <pre
                      dir="ltr"
                      className="overflow-x-auto rounded-lg bg-slate-900 px-3 py-2 font-mono text-[11px] text-slate-100"
                    >
                      docker compose up -d ocr-service
                    </pre>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STEP 2: CREATE / SIGN IN OPERATOR ACCOUNT */}
        {stepKey === 'operator' && (
          <div className="space-y-6">
            <div className="border-b border-slate-900/10 pb-4">
              <h2 className="text-base font-bold text-slate-900">
                {displayStepNumber}.{' '}
                {isOperatorReady
                  ? 'حساب اپراتور تایید شده است'
                  : needsBootstrap
                    ? 'ایجاد حساب اپراتور اصلی کلینیک'
                    : 'ورود با حساب اپراتور کلینیک'}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                {isOperatorReady
                  ? 'نشست اپراتور فعال است و می‌توانید دانلود مدل OCR و تنظیمات سرور را انجام دهید.'
                  : needsBootstrap
                    ? 'این حساب دسترسی کامل به تنظیمات سرور، مدیریت مدل OCR، کاربران و لاگ‌های سیستم را خواهد داشت.'
                    : 'حساب اپراتور قبلاً تعریف شده است. برای ادامه پیکربندی و دانلود مدل OCR با آن وارد شوید.'}
              </p>
            </div>

            {isOperatorReady && user ? (
              <div className="rounded-2xl border border-emerald-600/20 bg-emerald-50/75 p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" strokeWidth={1.6} aria-hidden="true" />
                    <div>
                      <div className="text-sm font-bold text-emerald-950">
                        {user.fullName}
                      </div>
                      <p className="mt-0.5 text-xs text-emerald-900/80">
                        نام کاربری: <span dir="ltr" className="font-mono font-semibold">{user.username}</span> · نقش: اپراتور کلینیک
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="filled"
                    icon={<ArrowLeft className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />}
                    onClick={() => setStepKey('ocr')}
                  >
                    ادامه به دانلود مدل OCR
                  </Button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleOperatorSubmit} className="mx-auto max-w-lg space-y-4">
                {needsBootstrap && (
                  <div>
                    <label
                      htmlFor="setup-op-fullname"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      نام و نام خانوادگی اپراتور
                    </label>
                    <div className="mt-1.5">
                      <Input
                        id="setup-op-fullname"
                        value={opFullName}
                        onValueChange={setOpFullName}
                        placeholder="مثال: دکتر مهدی رضایی"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="setup-op-username"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    نام کاربری اپراتور (انگلیسی)
                  </label>
                  <div className="mt-1.5" dir="ltr">
                    <Input
                      id="setup-op-username"
                      value={opUsername}
                      onValueChange={setOpUsername}
                      placeholder="root"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="setup-op-password"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    {needsBootstrap ? 'رمز عبور (حداقل ۸ کاراکتر)' : 'رمز عبور اپراتور'}
                  </label>
                  <div className="mt-1.5" dir="ltr">
                    <Input
                      id="setup-op-password"
                      type="password"
                      value={opPassword}
                      onValueChange={setOpPassword}
                      placeholder="••••••••"
                    />
                  </div>
                </div>

                {needsBootstrap && (
                  <div>
                    <label
                      htmlFor="setup-op-password-confirm"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      تکرار رمز عبور
                    </label>
                    <div className="mt-1.5" dir="ltr">
                      <Input
                        id="setup-op-password-confirm"
                        type="password"
                        value={opPasswordConfirm}
                        onValueChange={setOpPasswordConfirm}
                        placeholder="••••••••"
                      />
                    </div>
                  </div>
                )}

                {opError && (
                  <div className="rounded-xl border border-rose-500/25 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                    {opError}
                  </div>
                )}

                <div className="pt-1">
                  <Button
                    type="submit"
                    variant="filled"
                    disabled={opSubmitting}
                    icon={
                      opSubmitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : needsBootstrap ? (
                        <UserPlus className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                      ) : (
                        <KeyRound className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                      )
                    }
                    className="w-full justify-center"
                  >
                    {opSubmitting
                      ? 'در حال ثبت...'
                      : needsBootstrap
                        ? 'ساخت حساب اپراتور و ادامه'
                        : 'ورود اپراتور و ادامه'}
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* LOCKED NOTICE IF JUMPING AHEAD WITHOUT OPERATOR AUTH */}
        {!isOperatorReady &&
          (stepKey === 'ocr' || stepKey === 'llm' || stepKey === 'finish') && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-amber-500/25 bg-amber-50/75 px-5 py-10 text-center">
              <KeyRound className="mb-3 h-7 w-7 text-amber-700" strokeWidth={1.5} aria-hidden="true" />
              <h3 className="text-sm font-bold text-slate-900">
                ابتدا حساب اپراتور را تنظیم کنید
              </h3>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-600">
                برای حفظ امنیت سرور، دانلود مدل OCR و تغییر تنظیمات تنها پس از ایجاد یا ورود به حساب اپراتور امکان‌پذیر است.
              </p>
              <div className="mt-4">
                <Button
                  variant="filled"
                  onClick={() => setStepKey('operator')}
                  icon={<UserPlus className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />}
                >
                  رفتن به مرحله حساب اپراتور
                </Button>
              </div>
            </div>
          )}

        {/* STEP 3: OCR ENGINE & GRANITE DOCLING V2 MODEL DOWNLOAD */}
        {isOperatorReady && stepKey === 'ocr' && (
          <div className="space-y-6">
            <div className="border-b border-slate-900/10 pb-4">
              <h2 className="text-base font-bold text-slate-900">
                {displayStepNumber}. انتخاب موتور OCR و دانلود مدل Granite Docling V2
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                موتور پیش‌فرض سامانه{' '}
                <span dir="ltr" className="font-mono font-semibold text-teal-800">
                  granite_docling_v2_500m
                </span>{' '}
                است که جدول‌های آزمایشگاهی را مستقیماً به Markdown ساختاریافته تبدیل می‌کند.
              </p>
            </div>

            {/* Engine selector */}
            <div
              role="radiogroup"
              aria-label="انتخاب موتور استخراج متن"
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
            >
              {OCR_OPTIONS.map((opt) => {
                const selected = ocrEngine === opt.mode;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setOcrEngine(opt.mode)}
                    className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                      selected
                        ? 'border-teal-700/40 bg-white/95 shadow-[0_4px_14px_rgba(15,118,110,0.10)]'
                        : 'border-slate-900/10 bg-white/55 hover:bg-white/80'
                    }`}
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="mt-0.5 shrink-0">{renderOcrIcon(opt.mode)}</span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-slate-900">
                            {opt.title}
                          </span>
                          {opt.recommended && (
                            <span className="text-[11px] font-semibold text-teal-700">
                              (پیش‌فرض)
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                          {opt.subtitle}
                        </p>
                      </div>
                    </div>
                    {selected && (
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" strokeWidth={2} aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* GRANITE DOCLING V2 DOWNLOAD PANEL */}
            {ocrEngine === 'paddle_easy_ocr' && (
              <div className="space-y-4 rounded-2xl border border-teal-700/20 bg-white/75 p-4 sm:p-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                  <div className="sm:col-span-7">
                    <label
                      htmlFor="setup-local-ocr-url"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      آدرس میکروسرویس OCR محلی
                    </label>
                    <div className="mt-1.5" dir="ltr">
                      <Input
                        id="setup-local-ocr-url"
                        value={localOcrUrl}
                        onValueChange={setLocalOcrUrl}
                        placeholder="http://localhost:8866/ocr"
                      />
                    </div>
                  </div>
                  <div className="sm:col-span-5">
                    <label
                      htmlFor="setup-local-ocr-env"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      متغیر محیطی توکن (اختیاری)
                    </label>
                    <div className="mt-1.5" dir="ltr">
                      <Input
                        id="setup-local-ocr-env"
                        value={localOcrKeyEnvVar}
                        onValueChange={(v) => setLocalOcrKeyEnvVar(v.toUpperCase())}
                        placeholder="LOCAL_OCR_API_KEY"
                      />
                    </div>
                  </div>
                </div>

                {modelStatus?.gpuHardwareAvailable || modelStatus?.cudaAvailable ? (
                  <div className="space-y-3 border-t border-slate-900/8 pt-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          استفاده از کارت گرافیک (CUDA / GPU)
                        </div>
                        <p className="text-[11px] text-slate-500">
                          شتاب‌دهنده شناسایی‌شده:{' '}
                          <span dir="ltr" className="font-mono text-slate-700">
                            {modelStatus.cudaDeviceName || 'NVIDIA GPU'}
                          </span>
                          {modelStatus.cudaAvailable ? (
                            <span className="font-semibold text-emerald-700">
                              {' '}· PyTorch CUDA فعال ({modelStatus.torchVariant || 'cuda'})
                            </span>
                          ) : (
                            <span>
                              {' '}· نسخه فعلی PyTorch:{' '}
                              <span dir="ltr" className="font-mono text-slate-700">
                                {modelStatus.torchVariant || 'cpu'}
                              </span>
                              {' '}— با فعال‌سازی، نسخه GPU دانلود و نصب می‌شود
                            </span>
                          )}
                        </p>
                      </div>
                      <Switch
                        aria-label="استفاده از GPU برای مدل Granite Docling V2"
                        checked={localOcrUseGpu}
                        disabled={isTorchInstalling || startingTorchInstall}
                        onCheckedChange={handleToggleGpu}
                      />
                    </div>

                    {/* Inline PyTorch CUDA installer progress panel */}
                    {(isTorchInstalling ||
                      startingTorchInstall ||
                      torchStatus?.status === 'error' ||
                      torchStatus?.restartRequired ||
                      (localOcrUseGpu && !modelStatus.cudaAvailable)) && (
                      <div className="rounded-xl border border-teal-700/20 bg-teal-50/50 p-3.5">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-start gap-2">
                            {isTorchInstalling || startingTorchInstall ? (
                              <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-teal-700" strokeWidth={1.6} aria-hidden="true" />
                            ) : torchStatus?.status === 'error' ? (
                              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" strokeWidth={1.6} aria-hidden="true" />
                            ) : torchStatus?.restartRequired ? (
                              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" strokeWidth={1.6} aria-hidden="true" />
                            ) : (
                              <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" strokeWidth={1.6} aria-hidden="true" />
                            )}
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900">
                                نصب نسخه GPU PyTorch (CUDA 12.4)
                              </div>
                              <p className="mt-0.5 text-[11px] text-slate-600">
                                {torchStatus?.phaseFa ||
                                  'برای استفاده از کارت گرافیک، بسته GPU PyTorch (حدود ۲.۵ گیگابایت) نصب خواهد شد.'}
                              </p>
                            </div>
                          </div>
                          <span className="shrink-0 text-xs font-bold text-slate-900 tabular-nums">
                            {toPersianDigits(torchStatus?.progress ?? 0)}٪
                          </span>
                        </div>

                        <div
                          role="progressbar"
                          aria-label="پیشرفت نصب نسخه GPU PyTorch"
                          aria-valuenow={torchStatus?.progress ?? 0}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-200/90"
                        >
                          <div
                            className={`h-full rounded-full transition-[width] duration-300 ease-out ${
                              torchStatus?.status === 'error'
                                ? 'bg-rose-600'
                                : torchStatus?.restartRequired
                                  ? 'bg-amber-500'
                                  : torchStatus?.status === 'ready'
                                    ? 'bg-emerald-600'
                                    : 'bg-teal-700'
                            }`}
                            style={{
                              width: `${Math.max(0, Math.min(100, torchStatus?.progress ?? 0))}%`,
                            }}
                          />
                        </div>

                        {/* Real byte-level progress metrics */}
                        {torchStatus && (torchStatus.totalBytes > 0 || torchStatus.filesTotal > 0 || torchStatus.speedBps > 0) && (
                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              {torchStatus.totalBytes > 0 && (
                                <span>
                                  حجم: {formatBytes(torchStatus.downloadedBytes)} از{' '}
                                  {formatBytes(torchStatus.totalBytes)}
                                </span>
                              )}
                              {torchStatus.filesTotal > 0 && (
                                <span>
                                  بسته‌ها: {toPersianDigits(torchStatus.filesCompleted)} /{' '}
                                  {toPersianDigits(torchStatus.filesTotal)}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-3">
                              {torchStatus.speedBps > 0 && (
                                <span>سرعت: {formatSpeed(torchStatus.speedBps)}</span>
                              )}
                              {torchStatus.etaSeconds !== null && torchStatus.etaSeconds > 0 && (
                                <span>زمان باقی‌مانده: {formatEta(torchStatus.etaSeconds)}</span>
                              )}
                            </div>
                          </div>
                        )}

                        {(torchStatus?.currentFile || torchStatus?.currentLine) && isTorchInstalling && (
                          <div className="mt-1.5 truncate text-[10px] font-mono text-slate-500" dir="ltr">
                            {torchStatus.currentFile || torchStatus.currentLine}
                          </div>
                        )}

                        {torchStatus?.error && (
                          <div className="mt-2 rounded-lg border border-rose-500/20 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800">
                            {torchStatus.error}
                          </div>
                        )}

                        {!isTorchInstalling &&
                          !startingTorchInstall &&
                          !modelStatus.cudaAvailable &&
                          !torchStatus?.restartRequired && (
                            <div className="mt-2.5">
                              <Button
                                variant="glass"
                                icon={<Download className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />}
                                onClick={() => void handleInstallTorchGpu()}
                              >
                                {torchStatus?.status === 'error'
                                  ? 'تلاش مجدد نصب PyTorch GPU'
                                  : 'شروع نصب PyTorch GPU (~2.5 GB)'}
                              </Button>
                            </div>
                          )}
                      </div>
                    )}
                  </div>
                ) : (
                  modelStatus?.reachable && (
                    <div className="border-t border-slate-900/8 pt-3 text-[11px] text-slate-500">
                      حالت اجرا: پردازنده مرکزی (CPU)
                      {modelStatus.torchVariant ? (
                        <>
                          {' '}· نسخه PyTorch:{' '}
                          <span dir="ltr" className="font-mono text-slate-700">
                            {modelStatus.torchVariant}
                          </span>
                        </>
                      ) : null}
                    </div>
                  )
                )}

                {/* Download Screen with Progress Bar */}
                <div className="rounded-xl border border-slate-900/10 bg-slate-50/90 p-4 sm:p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-start gap-2.5">
                      {modelStatus?.status === 'ready' ? (
                        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" strokeWidth={1.6} aria-hidden="true" />
                      ) : isModelActive ? (
                        <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-teal-700" strokeWidth={1.6} aria-hidden="true" />
                      ) : modelStatus?.status === 'error' ? (
                        <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" strokeWidth={1.6} aria-hidden="true" />
                      ) : modelStatus?.status === 'unreachable' ? (
                        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" strokeWidth={1.6} aria-hidden="true" />
                      ) : (
                        <Download className="mt-0.5 h-5 w-5 shrink-0 text-teal-700" strokeWidth={1.6} aria-hidden="true" />
                      )}
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          مدل{' '}
                          <span dir="ltr" className="font-mono text-teal-800">
                            {modelStatus?.modelId || 'granite_docling_v2_500m'}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-600">
                          {modelStatus?.phaseFa || 'آماده بررسی و دانلود وزن‌های مدل'}
                        </p>
                      </div>
                    </div>

                    <span className="shrink-0 text-sm font-bold text-slate-900 tabular-nums">
                      {toPersianDigits(progressPct)}٪
                    </span>
                  </div>

                  {/* Real Progress Bar */}
                  <div
                    role="progressbar"
                    aria-label="پیشرفت دانلود مدل Granite Docling V2"
                    aria-valuenow={progressPct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="mt-4 h-3 w-full overflow-hidden rounded-full bg-slate-200/90"
                  >
                    <div
                      className={`h-full rounded-full transition-[width] duration-300 ease-out ${
                        modelStatus?.status === 'ready'
                          ? 'bg-emerald-600'
                          : modelStatus?.status === 'error'
                            ? 'bg-rose-600'
                            : modelStatus?.status === 'unreachable'
                              ? 'bg-amber-500'
                              : 'bg-teal-700'
                      }`}
                      style={{ width: `${Math.max(0, Math.min(100, progressPct))}%` }}
                    />
                  </div>

                  {/* Progress Metrics Row */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] text-slate-600 tabular-nums">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>
                        مخزن:{' '}
                        <span dir="ltr" className="font-mono text-slate-800">
                          {modelStatus?.repoId || 'ibm-granite/granite-docling-258M'}
                        </span>
                      </span>
                      {modelStatus && modelStatus.totalBytes > 0 && (
                        <span>
                          حجم: {formatBytes(modelStatus.downloadedBytes)} از{' '}
                          {formatBytes(modelStatus.totalBytes)}
                        </span>
                      )}
                      {modelStatus && modelStatus.cachedOnDisk && modelStatus.diskSizeBytes > 0 && (
                        <span className="font-semibold text-emerald-700">
                          ذخیره‌شده روی سرور: {formatBytes(modelStatus.diskSizeBytes)}
                        </span>
                      )}
                      {modelStatus && modelStatus.filesTotal > 0 && (
                        <span>
                          فایل‌ها: {toPersianDigits(modelStatus.filesCompleted)} /{' '}
                          {toPersianDigits(modelStatus.filesTotal)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      {modelStatus && modelStatus.speedBps > 0 && (
                        <span>سرعت: {formatSpeed(modelStatus.speedBps)}</span>
                      )}
                      {modelStatus && modelStatus.etaSeconds !== null && modelStatus.etaSeconds > 0 && (
                        <span>زمان باقی‌مانده: {formatEta(modelStatus.etaSeconds)}</span>
                      )}
                    </div>
                  </div>

                  {modelStatus?.currentFile && isModelActive && (
                    <div className="mt-2 truncate text-[11px] text-slate-500" dir="ltr">
                      {modelStatus.currentFile}
                    </div>
                  )}

                  {modelStatus?.error && (
                    <div className="mt-3 rounded-lg border border-rose-500/20 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                      {modelStatus.error}
                    </div>
                  )}

                  {/* Actions */}
                  <div className="mt-4 flex flex-wrap items-center gap-2.5">
                    {!isModelReady && (
                      <Button
                        variant="filled"
                        disabled={startingDownload || isModelActive || isTorchInstalling}
                        icon={
                          startingDownload || isModelActive ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <Download className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                          )
                        }
                        onClick={() => void handleStartDownload()}
                      >
                        {isTorchInstalling
                          ? 'ابتدا نصب PyTorch GPU تمام شود...'
                          : isModelActive
                            ? 'در حال دانلود و آماده‌سازی...'
                            : modelStatus?.status === 'error'
                              ? 'تلاش مجدد برای دانلود مدل'
                              : 'دانلود مدل Granite Docling V2'}
                      </Button>
                    )}

                    <Button
                      variant="glass"
                      disabled={checkingModel}
                      icon={
                        checkingModel ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <RefreshCw className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                        )
                      }
                      onClick={() => void checkOcrModelStatus(false)}
                    >
                      بررسی وضعیت سرویس
                    </Button>

                    {isModelReady && (
                      <span className="text-xs font-semibold text-emerald-700">
                        مدل آماده استخراج متن است.
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Quick config for alternative OCR engines */}
            {ocrEngine === 'azure_doc_intel' && (
              <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-900/10 bg-white/65 p-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="setup-azure-url" className="block text-xs font-semibold text-slate-700">
                    آدرس Endpoint سرویس Azure
                  </label>
                  <div className="mt-1.5" dir="ltr">
                    <Input
                      id="setup-azure-url"
                      value={azureDocEndpoint}
                      onValueChange={setAzureDocEndpoint}
                      placeholder="https://my-resource.cognitiveservices.azure.com"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="setup-azure-env" className="block text-xs font-semibold text-slate-700">
                    متغیر محیطی کلید روی سرور
                  </label>
                  <div className="mt-1.5" dir="ltr">
                    <Input
                      id="setup-azure-env"
                      value={azureDocKeyEnvVar}
                      onValueChange={(v) => setAzureDocKeyEnvVar(v.toUpperCase())}
                      placeholder="AZURE_DOCUMENT_INTELLIGENCE_KEY"
                    />
                  </div>
                </div>
              </div>
            )}

            {ocrEngine === 'google_vision' && (
              <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-900/10 bg-white/65 p-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="setup-gv-url" className="block text-xs font-semibold text-slate-700">
                    آدرس Endpoint سرویس Google Vision
                  </label>
                  <div className="mt-1.5" dir="ltr">
                    <Input
                      id="setup-gv-url"
                      value={googleVisionEndpoint}
                      onValueChange={setGoogleVisionEndpoint}
                      placeholder="https://vision.googleapis.com/v1/images:annotate"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="setup-gv-env" className="block text-xs font-semibold text-slate-700">
                    متغیر محیطی کلید روی سرور
                  </label>
                  <div className="mt-1.5" dir="ltr">
                    <Input
                      id="setup-gv-env"
                      value={googleVisionKeyEnvVar}
                      onValueChange={(v) => setGoogleVisionKeyEnvVar(v.toUpperCase())}
                      placeholder="GOOGLE_CLOUD_VISION_API_KEY"
                    />
                  </div>
                </div>
              </div>
            )}

            {ocrEngine === 'vision_llm' && (
              <div className="rounded-2xl border border-slate-900/10 bg-white/65 p-4 text-xs text-slate-700">
                <label htmlFor="setup-vision-model" className="block font-semibold text-slate-800">
                  نام مدل بینایی (Vision OCR Model)
                </label>
                <div className="mt-1.5 max-w-sm" dir="ltr">
                  <Input
                    id="setup-vision-model"
                    value={ocrModel}
                    onValueChange={setOcrModel}
                    placeholder="gpt-4o-mini"
                  />
                </div>
                <p className="mt-2 text-[11px] text-slate-500">
                  تنظیمات آدرس سرور و کلید API در مرحله بعدی انجام می‌شود.
                </p>
              </div>
            )}
          </div>
        )}

        {/* STEP 4: LLM PROVIDER CONFIGURATION */}
        {isOperatorReady && stepKey === 'llm' && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 border-b border-slate-900/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {displayStepNumber}. اتصال به سرویس مدل تحلیل (LLM API)
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  کلیدهای API صرفاً از طریق متغیرهای محیطی سرور خوانده می‌شوند و در مرورگر ذخیره نمی‌گردند.
                </p>
              </div>
              <Button
                variant="glass"
                disabled={testingLlm}
                icon={
                  testingLlm ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Wifi className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                  )
                }
                onClick={() => void handleTestLlm()}
                className="shrink-0 self-start sm:self-auto"
              >
                {testingLlm ? 'در حال تست...' : 'تست اتصال'}
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {PROVIDER_PRESETS.map((preset) => {
                const selected = provider === preset.mode;
                return (
                  <button
                    key={preset.mode}
                    type="button"
                    onClick={() => handleSelectProviderPreset(preset)}
                    className={`flex flex-col gap-1 rounded-xl border p-3.5 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                      selected
                        ? 'border-teal-700/40 bg-white/95 shadow-[0_4px_14px_rgba(15,118,110,0.10)]'
                        : 'border-slate-900/10 bg-white/55 hover:bg-white/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-xs font-bold text-slate-900">
                        {renderProviderIcon(preset.mode)}
                        {preset.title}
                      </span>
                      {selected && (
                        <Check className="h-4 w-4 text-teal-700" strokeWidth={2} aria-hidden="true" />
                      )}
                    </div>
                    <span className="text-[11px] leading-relaxed text-slate-500">
                      {preset.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="setup-llm-url" className="block text-xs font-semibold text-slate-700">
                  آدرس سرور مدل (Base URL)
                </label>
                <div className="mt-1.5" dir="ltr">
                  <Input
                    id="setup-llm-url"
                    value={llmBaseUrl}
                    onValueChange={setLlmBaseUrl}
                    placeholder={activeProviderPreset.defaultBaseUrl}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="setup-llm-model" className="block text-xs font-semibold text-slate-700">
                  نام مدل تحلیل آزمایش (Analysis Model)
                </label>
                <div className="mt-1.5" dir="ltr">
                  <Input
                    id="setup-llm-model"
                    value={llmModel}
                    onValueChange={setLlmModel}
                    placeholder={activeProviderPreset.defaultModel}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="setup-llm-env" className="block text-xs font-semibold text-slate-700">
                  نام متغیر محیطی کلید روی سرور
                </label>
                <div className="mt-1.5" dir="ltr">
                  <Input
                    id="setup-llm-env"
                    value={apiKeyEnvVar}
                    onValueChange={(v) => setApiKeyEnvVar(v.toUpperCase())}
                    placeholder={activeProviderPreset.defaultEnvVar}
                  />
                </div>
              </div>
            </div>

            {llmTestResult && (
              <div
                className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs ${
                  llmTestResult.ok
                    ? 'border-emerald-600/20 bg-emerald-50/80 text-emerald-900'
                    : 'border-amber-600/20 bg-amber-50/80 text-amber-900'
                }`}
              >
                {llmTestResult.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" strokeWidth={1.6} aria-hidden="true" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" strokeWidth={1.6} aria-hidden="true" />
                )}
                <span>{llmTestResult.message}</span>
              </div>
            )}
          </div>
        )}

        {/* STEP 5: CLINICAL DEFAULTS & SUMMARY */}
        {isOperatorReady && stepKey === 'finish' && (
          <div className="space-y-6">
            <div className="border-b border-slate-900/10 pb-4">
              <h2 className="text-base font-bold text-slate-900">
                {displayStepNumber}. تنظیمات بالینی و تایید نهایی
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                پارامترهای پیش‌فرض کیفیت OCR و آستانه غربالگری تریزومی را بررسی کرده و راه‌اندازی سرور را تکمیل کنید.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-900/10 bg-white/65 p-4">
                <label
                  htmlFor="setup-trisomy-cutoff"
                  className="block text-xs font-semibold text-slate-800"
                >
                  آستانه عددی پرخطر تریزومی (1:N)
                </label>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  در صورتی که گزارش برچسب صریح نداشته باشد، نسبت‌های برابر یا کوچک‌تر از این عدد پرخطر دسته‌بندی می‌شوند.
                </p>
                <div className="mt-2.5" dir="ltr">
                  <Input
                    id="setup-trisomy-cutoff"
                    type="number"
                    min="10"
                    max="5000"
                    value={String(trisomyHighRiskCutoff)}
                    onValueChange={(v) =>
                      setTrisomyHighRiskCutoff(Number.isNaN(Number(v)) ? 100 : Number(v))
                    }
                  />
                </div>
              </div>

              <div className="rounded-xl border border-slate-900/10 bg-white/65 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">
                      رد کردن خودکار صفحات تار
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      حداقل امتیاز وضوح تصویر (۰ تا ۹۰)
                    </p>
                  </div>
                  <Switch
                    aria-label="رد کردن خودکار صفحات تار"
                    checked={skipBlurryPages}
                    onCheckedChange={setSkipBlurryPages}
                  />
                </div>
                <div className="mt-2.5" dir="ltr">
                  <Input
                    aria-label="حداقل امتیاز وضوح تصویر"
                    type="number"
                    min="0"
                    max="90"
                    value={String(minOcrQuality)}
                    onValueChange={(v) =>
                      setMinOcrQuality(Number.isNaN(Number(v)) ? 30 : Number(v))
                    }
                  />
                </div>
              </div>
            </div>

            {/* Summary */}
            <div className="rounded-2xl border border-slate-900/10 bg-white/60 p-4">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-900">
                <SlidersHorizontal className="h-4 w-4 text-teal-700" strokeWidth={1.5} aria-hidden="true" />
                <span>خلاصه پیکربندی سرور</span>
              </div>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-xs sm:grid-cols-2">
                <div className="flex items-center justify-between gap-2 border-b border-slate-900/8 pb-2">
                  <dt className="text-slate-500">موتور OCR:</dt>
                  <dd className="font-semibold text-slate-900">{selectedOcrOption.title}</dd>
                </div>
                <div className="flex items-center justify-between gap-2 border-b border-slate-900/8 pb-2">
                  <dt className="text-slate-500">وضعیت مدل Granite:</dt>
                  <dd
                    className={`font-semibold ${
                      isModelReady ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {ocrEngine !== 'paddle_easy_ocr'
                      ? 'غیرفعال (موتور جایگزین انتخاب شده)'
                      : isModelReady
                        ? 'آماده استفاده'
                        : 'دانلود در انتظار / آفلاین'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 border-b border-slate-900/8 pb-2 sm:border-b-0 sm:pb-0">
                  <dt className="text-slate-500">سرویس LLM:</dt>
                  <dd className="font-semibold text-slate-900">{activeProviderPreset.title}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">مدل تحلیل:</dt>
                  <dd dir="ltr" className="truncate font-mono font-semibold text-slate-900">
                    {llmModel}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        )}
      </GlassCard>

      {/* Bottom Wizard Navigation */}
      <footer className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          {!isFirstStep && (
            <Button
              variant="glass"
              icon={<ArrowRight className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />}
              onClick={goPrev}
            >
              مرحله قبل
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {stepKey === 'ocr' && isOperatorReady && ocrEngine === 'paddle_easy_ocr' && !isModelReady && (
            <span className="text-[11px] text-slate-600">
              امکان ادامه و تکمیل دانلود در مراحل بعدی هم وجود دارد.
            </span>
          )}

          {!isLastStep ? (
            <Button
              variant="filled"
              disabled={stepKey === 'operator' && !isOperatorReady}
              icon={<ArrowLeft className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />}
              onClick={goNext}
            >
              مرحله بعد
            </Button>
          ) : (
            <Button
              variant="filled"
              disabled={saving || !isOperatorReady}
              icon={
                saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                )
              }
              onClick={() => void handleCompleteSetup()}
            >
              {saving ? 'در حال ذخیره...' : 'تکمیل راه‌اندازی و ورود به سامانه'}
            </Button>
          )}
        </div>
      </footer>
    </div>
  );
}

function StatusRow({
  icon,
  title,
  detail,
  badge,
  tone,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  badge: string;
  tone: 'ok' | 'warn' | 'neutral';
}) {
  const badgeColor =
    tone === 'ok'
      ? 'text-emerald-700 bg-emerald-500/10'
      : tone === 'warn'
        ? 'text-amber-800 bg-amber-500/15'
        : 'text-slate-600 bg-slate-500/10';

  return (
    <div className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="mt-0.5 shrink-0">{icon}</span>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-900">{title}</div>
          <div className="truncate text-[11px] text-slate-500">{detail}</div>
        </div>
      </div>
      <span
        className={`shrink-0 self-start rounded-lg px-2.5 py-1 text-[11px] font-semibold sm:self-auto ${badgeColor}`}
      >
        {badge}
      </span>
    </div>
  );
}
