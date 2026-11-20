import { Button } from 'glisse';
import { GlassCard } from './GlassCard';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  FileEdit,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import type { AnalysisJob, PipelineStage } from '../types/lab';
import { toPersianDigits } from '../utils/formatters';

interface AiAnalysisScreenProps {
  job: AnalysisJob;
  onRetry: () => void;
  onEditOcr?: () => void;
  onBackToDashboard: () => void;
}

const STEPS: Array<{
  key: PipelineStage;
  title: string;
  description: string;
}> = [
  {
    key: 'ai_validating',
    title: 'اعتبارسنجی داده‌ها',
    description: 'یکپارچه‌سازی متن استخراج‌شده و تشخیص نام فاکتورها و واحدها',
  },
  {
    key: 'ai_matching',
    title: 'تطبیق محدوده مرجع',
    description: 'مقایسه مقادیر عددی با بازه‌های نرمال بالینی آزمایشگاه',
  },
  {
    key: 'ai_insights',
    title: 'تولید تحلیل هوشمند',
    description: 'تنظیم خلاصه پزشکی، امتیاز سلامت و توضیحات ساده به زبان فارسی',
  },
];

function getStepOrder(stage: PipelineStage): number {
  switch (stage) {
    case 'ai_validating':
      return 0;
    case 'ai_matching':
      return 1;
    case 'ai_insights':
      return 2;
    case 'done':
      return 3;
    default:
      return 0;
  }
}

export function AiAnalysisScreen({
  job,
  onRetry,
  onEditOcr,
  onBackToDashboard,
}: AiAnalysisScreenProps) {
  const isFailed = job.status === 'failed';
  const currentStepIndex = getStepOrder(job.stage);

  if (isFailed) {
    return (
      <section className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <GlassCard className="rounded-2xl p-6 text-center sm:p-8">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
            <AlertCircle className="h-7 w-7" aria-hidden="true" />
          </div>

          <h1 className="mt-4 text-xl font-bold text-slate-900">
            پردازش آزمایش با خطا متوقف شد
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            {job.error_message || 'خطایی هنگام استخراج یا تحلیل هوش مصنوعی رخ داد.'}
          </p>

          <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
            <Button
              variant="filled"
              icon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}
              onClick={onRetry}
            >
              تلاش مجدد
            </Button>
            {onEditOcr && Boolean(job.ocr_text?.trim() || job.pages.length > 0) && (
              <Button
                variant="glass"
                icon={<FileEdit className="h-4 w-4" aria-hidden="true" />}
                onClick={onEditOcr}
              >
                بازبینی و ویرایش متن OCR
              </Button>
            )}
            <Button variant="glass" onClick={onBackToDashboard}>
              بازگشت به داشبورد
            </Button>
          </div>
        </GlassCard>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
      <GlassCard className="rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col items-center text-center">
          <div className="relative flex h-24 w-24 items-center justify-center">
            <div className="absolute inset-0 animate-ping rounded-full bg-teal-100 opacity-60 motion-reduce:animate-none" />
            <div className="relative flex h-20 w-20 items-center justify-center rounded-full border border-teal-200 bg-teal-50 text-teal-700">
              <Cpu className="h-8 w-8" aria-hidden="true" />
            </div>
          </div>

          <h1 className="mt-5 text-xl font-bold text-slate-900 sm:text-2xl">
            تحلیل هوشمند آزمایش «{job.title}»
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            زمان تقریبی: حدود ۳۰ ثانیه · پیشرفت لحظه‌ای: {toPersianDigits(job.progress)}٪
          </p>
        </div>

        <div className="mt-8 space-y-3 border-t border-slate-900/10 pt-6">
          {STEPS.map((step, index) => {
            const isCompleted = index < currentStepIndex;
            const isActive = index === currentStepIndex;

            return (
              <div
                key={step.key}
                className={`flex items-start gap-3.5 rounded-xl border p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] transition-colors ${
                  isActive
                    ? 'border-teal-300/80 bg-teal-50/50'
                    : isCompleted
                      ? 'border-emerald-200/80 bg-emerald-50/40'
                      : 'lab-glass-well'
                }`}
              >
                <div className="mt-0.5 shrink-0">
                  {isCompleted ? (
                    <CheckCircle2
                      className="h-5 w-5 text-emerald-600"
                      aria-hidden="true"
                    />
                  ) : isActive ? (
                    <Loader2
                      className="h-5 w-5 animate-spin text-teal-700 motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  ) : (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full border border-slate-300 text-[11px] font-semibold text-slate-500">
                      {toPersianDigits(index + 1)}
                    </span>
                  )}
                </div>

                <div>
                  <h2
                    className={`text-sm font-semibold ${
                      isActive
                        ? 'text-teal-900'
                        : isCompleted
                          ? 'text-emerald-900'
                          : 'text-slate-600'
                    }`}
                  >
                    {step.title}
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    {step.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-6 flex justify-end border-t border-slate-200/70 pt-4">
          <Button variant="glass" onClick={onBackToDashboard}>
            بازگشت به داشبورد
          </Button>
        </div>
      </GlassCard>
    </section>
  );
}
