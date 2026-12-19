export type HealthLabel = 'عالی' | 'خوب' | 'متوسط' | 'ضعیف' | 'بحرانی';

export type FactorStatus = 'نرمال' | 'بالا' | 'پایین' | 'ناشناخت';

export type JobStatus = 'pending' | 'processing' | 'done' | 'failed';

export type PipelineStage =
  | 'queued'
  | 'ocr'
  | 'ocr_review'
  | 'ai_validating'
  | 'ai_matching'
  | 'ai_insights'
  | 'done'
  | 'failed';

export type PageStatus = 'pending' | 'processing' | 'extracted' | 'skipped';

export interface PageArtifact {
  pageNumber: number;
  filename: string;
  mimeType: string;
  url: string;
  status: PageStatus;
  qualityScore?: number;
  ocrText?: string;
  skipReasonFa?: string;
}

export interface LabFactor {
  name: string;
  value: string;
  unit: string;
  reference_range: string;
  reference_min?: number | null;
  reference_max?: number | null;
  status: FactorStatus;
  clinical_significance?: string;
  explanation_fa: string;
}

export interface HealthRating {
  score: number;
  label: HealthLabel;
  reasoning: string;
}

export const LAB_CATEGORIES = [
  'چک‌آپ کامل',
  'غربالگری بارداری و تریزومی',
  'آزمایش خون (CBC)',
  'قند و دیابت',
  'چربی خون و قلب',
  'کبد و گوارش',
  'کلیه و مجاری ادراری',
  'تیروئید و هورمون‌ها',
  'ویتامین‌ها و املاح',
  'سایر آزمایش‌ها',
] as const;

export type TestCategory = (typeof LAB_CATEGORIES)[number];

export const TRISOMY_TEST_TYPES = [
  'غربالگری سه‌ماهه اول (NT + Double Marker)',
  'آزمایش سل‌فری (NIPT / cfDNA)',
  'کواد مارکر سه‌ماهه دوم (Quad Marker)',
  'غربالگری ترکیبی / سکوئنشال',
] as const;

export type TrisomyTestType = (typeof TRISOMY_TEST_TYPES)[number];

export type TrisomyRiskCategory =
  | 'low_risk'
  | 'high_risk'
  | 'intermediate'
  | 'unclear';

export type TrisomyRiskSource = 'lab_label' | 'numeric_cutoff' | 'not_reported';

export type TrisomyScreeningMethod =
  | 'cfdna'
  | 'combined_first_trimester'
  | 'quad_marker'
  | 'other';

export type TrisomyFinalResult =
  | 'negative'
  | 'intermediate_risk'
  | 'positive'
  | 'not_specified';

export interface TrisomyMaternalFactors {
  age_years: number | null;
  weight_kg: number | null;
  height_raw?: string | null;
  race_origin_raw?: string | null;
  parity?: string | number | null;
  smoking?: string | boolean | null;
  diabetes?: string | boolean | null;
  mother_had_preeclampsia?: string | boolean | null;
  conception_method?: string | null;
}

export interface TrisomyUltrasoundFactors {
  gestational_age_raw: string | null;
  gestational_weeks: number | null;
  gestational_days: number | null;
  dating_method: string | null;
  crl_mm: number | null;
  nt_mm: number | null;
  fetal_heart_rate_bpm: number | null;
  fetal_heart_activity?: string | null;
  other?: string[];
}

export interface TrisomyBiochemistryFactor {
  marker: string;
  value_raw: string | null;
  value: number | null;
  unit: string | null;
  mom_raw: string | null;
  mom: number | null;
  sample_date?: string | null;
  equipment?: string | null;
  reference_range_raw?: string | null;
}

export interface TrisomyCfdnaFactors {
  fetal_fraction_raw: string | null;
  fetal_fraction_percent: number | null;
  fetal_sex_raw: string | null;
}

export interface TrisomyExtractedFactors {
  maternal?: TrisomyMaternalFactors;
  ultrasound?: TrisomyUltrasoundFactors;
  biochemistry?: TrisomyBiochemistryFactor[];
  cfdna?: TrisomyCfdnaFactors;
  risk_basis_note?: string | null;
  calculation_software?: string | null;
  operator?: string | null;
}

export interface TrisomyOverallClassification {
  raw: string | null;
  normalized: 'low_risk' | 'intermediate_risk' | 'high_risk' | 'not_specified';
  source: 'explicit_report_label' | 'numeric_cutoff' | 'not_reported';
  scope?: string;
}

export interface TrisomyMainResult {
  condition: string;
  disease_name: string | null;
  background_risk_raw?: string | null;
  adjusted_risk_raw?: string | null;
  adjusted_risk_denominator?: number | null;
  risk_category_raw: string | null;
  risk_category_source?: TrisomyRiskSource;
  risk_category: TrisomyRiskCategory;
  numeric_risk: string | null;
  inconclusive?: boolean;
  explanation_fa?: string | null;
}

export interface TrisomyAdditionalResult {
  condition: string;
  risk_category_raw: string | null;
  risk_category: TrisomyRiskCategory;
  explanation_fa?: string | null;
}

export interface TrisomyDetails {
  is_cfdna_report: boolean;
  is_screening_report?: boolean;
  screening_method?: TrisomyScreeningMethod;
  fetal_fraction_percent: number | null;
  fetal_sex: 'Female' | 'Male' | null;
  overall_screening_classification?: TrisomyOverallClassification;
  final_result?: TrisomyFinalResult;
  inconclusive?: boolean;
  factors?: TrisomyExtractedFactors;
  main_results: TrisomyMainResult[];
  additional_results: TrisomyAdditionalResult[];
  unreadable_fields: string[];
  notes: string[];
}

export interface AiAnalysisResult {
  test_type: string;
  suggested_category?: TestCategory;
  test_categories?: string[];
  factors: LabFactor[];
  summary_fa: string;
  health_rating: HealthRating;
  tags: Record<string, HealthLabel>;
  possible_reasons: string[];
  trisomy_details?: TrisomyDetails;
}

export type UserRole = 'operator' | 'patient';

export type BillingPlanId =
  | 'none'
  | 'pay_per_test'
  | 'pack_5'
  | 'monthly_unlimited';

export type JobBillingMode = 'operator_exempt' | Exclude<BillingPlanId, 'none'>;

export interface BillingPlanOption {
  id: Exclude<BillingPlanId, 'none'>;
  titleFa: string;
  subtitleFa: string;
  priceToman: number;
  creditsAdded: number;
  durationDays: number | null;
  unlimited: boolean;
  recommended?: boolean;
  featuresFa: string[];
}

export interface UserPublic {
  id: string;
  username: string;
  fullName: string;
  phone?: string;
  role: UserRole;
  billingExempt: boolean;
  activePlan: BillingPlanId;
  analysisCredits: number;
  unlimitedUntil: string | null;
  hasActiveUnlimited: boolean;
  canAnalyze: boolean;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  userId: string;
  userName: string;
  planId: Exclude<BillingPlanId, 'none'>;
  planTitleFa: string;
  amountToman: number;
  creditsGranted: number;
  paymentMethod: 'online_gateway' | 'clinic_counter';
  referenceCode: string;
  createdAt: string;
}

export interface AuthStatusResponse {
  operatorConfigured: boolean;
  operatorEnvActive: boolean;
  needsOperatorBootstrap: boolean;
  defaultOperatorUsername?: string;
}

export interface AuthSessionResponse {
  token: string;
  accessExpiresIn?: number;
  refreshExpiresIn?: number;
  user: UserPublic;
}

export interface AnalysisJob {
  id: string;
  title: string;
  category: TestCategory;
  category_auto?: boolean;
  trisomy_type?: TrisomyTestType;
  patient_context?: string;
  owner_id?: string;
  owner_name?: string;
  billing_mode?: JobBillingMode;
  payment_amount_toman?: number;
  status: JobStatus;
  stage: PipelineStage;
  progress: number;
  current_page: number;
  page_count: number;
  pages: PageArtifact[];
  ocr_text: string;
  ocr_engine_label?: string;
  ai_result: AiAnalysisResult | null;
  dart_health_score: number | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface PaginatedJobsResponse {
  count: number;
  page: number;
  page_size: number;
  results: AnalysisJob[];
}

export interface JobWsEvent {
  type:
    | 'job:snapshot'
    | 'ocr:page_started'
    | 'ocr:page_completed'
    | 'ocr:page_skipped'
    | 'ocr:review_ready'
    | 'ai:step'
    | 'job:done'
    | 'job:failed';
  job: AnalysisJob;
  message?: string;
  pageNumber?: number;
}

export interface QueueWsEvent {
  type: 'queue:snapshot' | JobWsEvent['type'];
  jobs?: AnalysisJob[];
  job?: AnalysisJob;
}

export type LlmProviderMode = 'openai' | 'openrouter' | 'openai_compatible';

export type OcrEngineMode =
  | 'azure_doc_intel'
  | 'google_vision'
  | 'paddle_easy_ocr'
  | 'vision_llm';

export type LocalOcrBackend = 'granite_docling_v2_500m';
export type AzureDocModelId = 'prebuilt-layout' | 'prebuilt-read';
export type AzureDocOutputFormat = 'markdown' | 'text';
export type GoogleVisionFeatureType = 'DOCUMENT_TEXT_DETECTION' | 'TEXT_DETECTION';

export interface LlmSettings {
  // OCR Engine Settings
  ocrEngine: OcrEngineMode;
  azureDocEndpoint: string;
  azureDocModelId: AzureDocModelId;
  azureDocApiVersion: string;
  azureDocOutputFormat: AzureDocOutputFormat;
  azureDocLocale: string;
  azureDocKeyEnvVar: string;
  googleVisionEndpoint: string;
  googleVisionFeature: GoogleVisionFeatureType;
  googleVisionLanguageHints: string;
  googleVisionReconstructLines: boolean;
  googleVisionKeyEnvVar: string;
  localOcrEngine: LocalOcrBackend;
  localOcrUrl: string;
  localOcrLanguages: string;
  localOcrUseTableStructure: boolean;
  localOcrReconstructLines: boolean;
  localOcrUseGpu: boolean;
  localOcrKeyEnvVar: string;

  // LLM Provider Settings
  provider: LlmProviderMode;
  llmBaseUrl: string;
  ocrModel: string;
  llmModel: string;
  apiKeyEnvVar: string;
  temperature: number;
  timeoutSeconds: number;
  skipBlurryPages: boolean;
  minOcrQuality: number;
  generalPrompt: string;
  trisomyPrompt: string;
  trisomyHighRiskCutoff: number;
  setupCompleted?: boolean;
  setupCompletedAt?: string | null;
  updatedAt: string;
}

export interface ServerEnvStatus {
  customEnvConfigured: boolean;
  activeEnvVarName: string;
  azureKeyConfigured: boolean;
  azureEnvVarName: string;
  googleVisionKeyConfigured: boolean;
  googleVisionEnvVarName: string;
  localOcrKeyConfigured: boolean;
  localOcrEnvVarName: string;
}

export interface SettingsResponse {
  settings: LlmSettings;
  envStatus: ServerEnvStatus;
  defaultGeneralPrompt: string;
  defaultTrisomyPrompt: string;
}

export interface TestConnectionResponse {
  ok: boolean;
  provider: LlmProviderMode;
  model: string;
  latencyMs?: number;
  message: string;
}

export interface TestOcrResponse {
  ok: boolean;
  ocrEngine: OcrEngineMode;
  detail?: string;
  latencyMs?: number;
  message: string;
}

export type OcrModelDownloadPhase =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'loading'
  | 'ready'
  | 'error'
  | 'unreachable';

export type TorchInstallPhase =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'installing'
  | 'ready'
  | 'error'
  | 'unreachable';

export interface TorchInstallStatus {
  reachable: boolean;
  status: TorchInstallPhase;
  targetVariant: string;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number | null;
  currentFile: string;
  filesCompleted: number;
  filesTotal: number;
  phaseFa: string;
  currentLine: string;
  restartRequired: boolean;
  gpuHardwareAvailable: boolean;
  deviceName: string | null;
  torchInstalled: boolean;
  torchVersion: string | null;
  torchVariant: string | null;
  cudaReady: boolean;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface OcrModelDownloadStatus {
  reachable: boolean;
  status: OcrModelDownloadPhase;
  modelId: string;
  repoId: string;
  serviceUrl: string;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number | null;
  currentFile: string;
  filesCompleted: number;
  filesTotal: number;
  phaseFa: string;
  cachedOnDisk: boolean;
  loadedInMemory: boolean;
  diskSizeBytes: number;
  cudaAvailable: boolean;
  gpuHardwareAvailable?: boolean;
  cudaDeviceName: string | null;
  torchVariant?: string | null;
  torchInstall?: TorchInstallStatus | null;
  packages?: {
    docling: boolean;
    torch: boolean;
    huggingface_hub: boolean;
  };
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface SetupStatusResponse {
  setupCompleted: boolean;
  setupCompletedAt: string | null;
  defaultOcrEngine: OcrEngineMode;
  defaultLocalOcrEngine: LocalOcrBackend;
  ocrEngine: OcrEngineMode;
  localOcrEngine: LocalOcrBackend;
  needsOperatorBootstrap: boolean;
  operatorConfigured: boolean;
  envStatus: ServerEnvStatus;
  settingsSummary?: {
    localOcrUrl: string;
    localOcrUseGpu: boolean;
    localOcrKeyEnvVar: string;
    provider: LlmProviderMode;
    llmBaseUrl: string;
    llmModel: string;
    ocrModel: string;
    apiKeyEnvVar: string;
    azureDocEndpoint: string;
    azureDocKeyEnvVar: string;
    googleVisionEndpoint: string;
    googleVisionKeyEnvVar: string;
    skipBlurryPages: boolean;
    minOcrQuality: number;
    trisomyHighRiskCutoff: number;
  };
}

export type SystemLogLevel = 'debug' | 'info' | 'warn' | 'error';

export type SystemLogSource =
  | 'api'
  | 'pipeline'
  | 'ocr'
  | 'llm'
  | 'auth'
  | 'storage'
  | 'settings'
  | 'proxy'
  | 'ws'
  | 'system';

export interface SystemLogEntry {
  id: string;
  timestamp: string;
  level: SystemLogLevel;
  source: SystemLogSource;
  message: string;
  jobId?: string | null;
  userId?: string | null;
  username?: string | null;
  method?: string | null;
  path?: string | null;
  statusCode?: number | null;
  durationMs?: number | null;
  details?: Record<string, unknown> | null;
  traceback?: string | null;
}

export interface SystemDiagnosticsSummary {
  ocrEngine: string;
  provider: string;
  llmBaseUrl: string;
  llmModel: string;
  ocrModel: string;
  apiKeyEnvVar: string;
  apiKeyConfigured: boolean;
  azureKeyConfigured: boolean;
  googleVisionKeyConfigured: boolean;
  localOcrKeyConfigured: boolean;
  djangoBackendUrl?: string;
}

export interface SystemLogsResponse {
  logs: SystemLogEntry[];
  total: number;
  backendMode: 'django' | 'express';
  diagnostics: SystemDiagnosticsSummary;
}

