export type HealthLabel = 'عالی' | 'خوب' | 'متوسط' | 'ضعیف' | 'بحرانی';

export type FactorStatus = 'نرمال' | 'بالا' | 'پایین' | 'ناشناخت';

export type JobStatus = 'pending' | 'processing' | 'done' | 'failed';

export type PipelineStage =
  | 'queued'
  | 'ocr'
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
  status: FactorStatus;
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

export interface AiAnalysisResult {
  test_type: string;
  suggested_category?: TestCategory;
  factors: LabFactor[];
  summary_fa: string;
  health_rating: HealthRating;
  tags: Record<string, HealthLabel>;
  possible_reasons: string[];
}

export interface AnalysisJob {
  id: string;
  title: string;
  category: TestCategory;
  category_auto?: boolean;
  trisomy_type?: TrisomyTestType;
  status: JobStatus;
  stage: PipelineStage;
  progress: number;
  current_page: number;
  page_count: number;
  pages: PageArtifact[];
  ocr_text: string;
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
