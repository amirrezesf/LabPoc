import { useMemo, useState } from 'react';
import { Button, SegmentedControl } from 'glisse';
import { GlassCard } from './GlassCard';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileSearch,
  Image as ImageIcon,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { AnalysisJob, PipelineStage } from '../types/lab';
import { formatShamsiDate, toPersianDigits } from '../utils/formatters';

type QueueFilter = 'active' | 'failed' | 'all';

interface ProcessingQueueScreenProps {
  isOperator?: boolean;
  jobs: AnalysisJob[];
  onOpenJob: (job: AnalysisJob) => void;
  onRetryJob: (jobId: string) => void;
  onDeleteJob: (jobId: string) => void;
  onAddNew: () => void;
}

const FLOW_STEPS: Array<{
  id: 'queued' | 'ocr' | 'ocr_review' | 'ai' | 'done';
  label: string;
}> = [
  { id: 'queued', label: '۱. دریافت تصاویر' },
  { id: 'ocr', label: '۲. استخراج OCR' },
  { id: 'ocr_review', label: '۳. تایید کاربر' },
  { id: 'ai', label: '۴. تحلیل هوشمند' },
  { id: 'done', label: '۵. آماده مشاهده' },
];

function getStageRank(stage: PipelineStage): number {
  switch (stage) {
    case 'queued':
      return 0;
    case 'ocr':
      return 1;
    case 'ocr_review':
      return 2;
    case 'ai_validating':
    case 'ai_matching':
    case 'ai_insights':
      return 3;
    case 'done':
      return 4;
    case 'failed':
      return -1;
  }
}

function getStageSubtitle(job: AnalysisJob): string {
  if (job.status === 'failed') {
    return job.error_message || 'خطا در پردازش پرونده';
  }
  switch (job.stage) {
    case 'queued':
      return 'در صف انتظار پردازش';
    case 'ocr':
      return `استخراج متن صفحه ${toPersianDigits(Math.max(1, job.current_page))} از ${toPersianDigits(Math.max(1, job.page_count))}`;
    case 'ocr_review':
      return 'متن استخراج شد — منتظر بازبینی و تایید شما پیش از تحلیل';
    case 'ai_validating':
      return 'اعتبارسنجی داده‌های آزمایش';
    case 'ai_matching':
      return 'تطبیق با بازه‌های مرجع پزشکی';
    case 'ai_insights':
      return 'تدوین خلاصه و توصیه‌های فارسی';
    case 'done':
      return 'تحلیل کامل شده و آماده مشاهده است';
    default:
      return 'در حال پردازش';
  }
}

export function ProcessingQueueScreen({
  isOperator = false,
  jobs,
  onOpenJob,
  onRetryJob,
  onDeleteJob,
  onAddNew,
}: ProcessingQueueScreenProps) {
  const [filter, setFilter] = useState<QueueFilter>('active');

  const counts = useMemo(() => {
    let active = 0;
    let failed = 0;
    let done = 0;
    for (const j of jobs) {
      if (j.status === 'pending' || j.status === 'processing') active += 1;
      else if (j.status === 'failed') failed += 1;
      else if (j.status === 'done') done += 1;
    }
    return { active, failed, done, all: jobs.length };
  }, [jobs]);

  const visibleJobs = useMemo(() => {
    if (filter === 'active') {
      return jobs.filter(
        (j) => j.status === 'pending' || j.status === 'processing'
      );
    }
    if (filter === 'failed') {
      return jobs.filter((j) => j.status === 'failed');
    }
    return jobs;
  }, [jobs, filter]);

  return (
    <section className="px-4 py-6 pb-14 sm:px-6 lg:px-7">
      {/* Top Toolbar */}
      <div className="flex flex-col gap-4 border-b border-white/60 pb-5 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
            روند و صف پردازش آزمایش‌ها
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600 tabular-nums">
            <span>{toPersianDigits(counts.active)} در حال اجرا</span>
            <span aria-hidden="true">·</span>
            <span>{toPersianDigits(counts.failed)} نیازمند بررسی</span>
            <span aria-hidden="true">·</span>
            <span>{toPersianDigits(counts.done)} تکمیل‌شده</span>
          </div>
        </div>

        <div dir="ltr" className="shrink-0 self-start md:self-auto">
          <SegmentedControl
            aria-label="فیلتر صف پردازش"
            value={filter}
            onValueChange={(v) => setFilter(v as QueueFilter)}
            style={
              {
                '--lg-tab-width': '102px',
                '--lg-tab-height': '36px',
              } as React.CSSProperties
            }
            items={[
              { value: 'all', label: 'همه' },
              { value: 'failed', label: 'ناموفق' },
              { value: 'active', label: 'در حال اجرا' },
            ]}
          />
        </div>
      </div>

      {/* Empty State */}
      {visibleJobs.length === 0 ? (
        <GlassCard className="mt-6 rounded-2xl p-10 text-center">
          <div className="lab-glass-well mx-auto flex h-14 w-14 items-center justify-center rounded-2xl text-teal-700">
            {filter === 'failed' ? (
              <CheckCircle2 className="h-7 w-7 text-emerald-600" aria-hidden="true" />
            ) : (
              <Clock className="h-7 w-7" aria-hidden="true" />
            )}
          </div>

          <h2 className="mt-4 text-base font-bold text-slate-900">
            {filter === 'active'
              ? 'در حال حاضر آزمایشی در صف پردازش نیست'
              : filter === 'failed'
                ? 'هیچ پردازش ناموفقی وجود ندارد'
                : 'هنوز آزمایشی ثبت نشده است'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-600">
            {filter === 'active'
              ? 'با ثبت یک برگه آزمایش جدید، مراحل دریافت تصویر، استخراج متن و تحلیل هوشمند را می‌توانید به‌صورت زنده در این بخش دنبال کنید.'
              : 'همه برگه‌های ارسال‌شده بدون خطا پردازش شده‌اند.'}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Button
              variant="filled"
              icon={<Plus className="h-4 w-4" aria-hidden="true" />}
              onClick={onAddNew}
            >
              افزودن آزمایش جدید
            </Button>
            {filter !== 'all' && jobs.length > 0 && (
              <Button variant="glass" onClick={() => setFilter('all')}>
                مشاهده تاریخچه پردازش‌ها ({toPersianDigits(jobs.length)})
              </Button>
            )}
          </div>
        </GlassCard>
      ) : (
        <div className="mt-6 space-y-4">
          {visibleJobs.map((job) => {
            const isFailed = job.status === 'failed';
            const isDone = job.status === 'done';
            const isActive = job.status === 'pending' || job.status === 'processing';
            const currentRank = getStageRank(job.stage);
            const extractedPages = job.pages.filter(
              (p) => p.status === 'extracted'
            ).length;
            const skippedPages = job.pages.filter(
              (p) => p.status === 'skipped'
            ).length;

            return (
              <GlassCard key={job.id} className="rounded-2xl p-5 sm:p-6">
                {/* Header Row */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-slate-900">
                        {job.title}
                      </h2>
                      <span
                        className={`text-xs font-semibold ${
                          isDone
                            ? 'text-emerald-700'
                            : isFailed
                              ? 'text-rose-700'
                              : 'text-teal-800'
                        }`}
                      >
                        {isDone
                          ? '✔ تکمیل‌شده'
                          : isFailed
                            ? '✖ ناموفق'
                            : '● در حال اجرا'}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span className="font-medium text-teal-800">
                        {job.category}
                      </span>
                      {isOperator && job.owner_name && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-700">
                            {job.owner_name}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{formatShamsiDate(job.created_at)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {toPersianDigits(Math.max(1, job.page_count))} صفحه
                      </span>
                      {extractedPages > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700 tabular-nums">
                            {toPersianDigits(extractedPages)} استخراج‌شده
                          </span>
                        </>
                      )}
                      {skippedPages > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 tabular-nums">
                            {toPersianDigits(skippedPages)} رد شده
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-sm font-bold text-slate-900 tabular-nums">
                      {toPersianDigits(job.progress)}٪
                    </span>
                  </div>
                </div>

                {/* Live Progress Bar */}
                <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-slate-900/10">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      isFailed
                        ? 'bg-rose-600'
                        : isDone
                          ? 'bg-emerald-600'
                          : 'bg-teal-600'
                    }`}
                    style={{ width: `${Math.max(4, Math.min(100, job.progress))}%` }}
                  />
                </div>

                {/* 5-Stage Pipeline Flow Stepper */}
                <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  {FLOW_STEPS.map((step, index) => {
                    const stepDone = isDone || (!isFailed && currentRank > index);
                    const stepCurrent =
                      !isFailed && !isDone && currentRank === index;

                    return (
                      <div
                        key={step.id}
                        className={`rounded-xl border px-3 py-2.5 text-xs transition-colors ${
                          stepCurrent
                            ? 'border-teal-600/35 bg-white/85 text-teal-900 shadow-sm'
                            : stepDone
                              ? 'border-emerald-600/20 bg-white/55 text-emerald-800'
                              : 'border-white/60 bg-white/35 text-slate-500'
                        }`}
                      >
                        <div className="flex items-center gap-2 font-semibold">
                          {stepDone ? (
                            <CheckCircle2
                              className="h-3.5 w-3.5 shrink-0 text-emerald-600"
                              aria-hidden="true"
                            />
                          ) : stepCurrent ? (
                            <Loader2
                              className="h-3.5 w-3.5 shrink-0 animate-spin text-teal-700"
                              aria-hidden="true"
                            />
                          ) : step.id === 'queued' ? (
                            <ImageIcon
                              className="h-3.5 w-3.5 shrink-0 text-slate-400"
                              aria-hidden="true"
                            />
                          ) : step.id === 'ocr' ? (
                            <FileSearch
                              className="h-3.5 w-3.5 shrink-0 text-slate-400"
                              aria-hidden="true"
                            />
                          ) : (
                            <Sparkles
                              className="h-3.5 w-3.5 shrink-0 text-slate-400"
                              aria-hidden="true"
                            />
                          )}
                          <span className="truncate">{step.label}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Current Stage Message + Actions */}
                <div className="mt-4 flex flex-col gap-3 border-t border-slate-900/10 pt-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-2 text-xs">
                    {isFailed ? (
                      <AlertTriangle
                        className="h-4 w-4 shrink-0 text-rose-600"
                        aria-hidden="true"
                      />
                    ) : isDone ? (
                      <CheckCircle2
                        className="h-4 w-4 shrink-0 text-emerald-600"
                        aria-hidden="true"
                      />
                    ) : (
                      <Sparkles
                        className="h-4 w-4 shrink-0 text-teal-700"
                        aria-hidden="true"
                      />
                    )}
                    <span
                      className={`truncate ${
                        isFailed ? 'font-medium text-rose-800' : 'text-slate-700'
                      }`}
                    >
                      {getStageSubtitle(job)}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {isFailed && (
                      <>
                        <Button
                          variant="filled"
                          icon={
                            <RotateCcw className="h-4 w-4" aria-hidden="true" />
                          }
                          onClick={() => onRetryJob(job.id)}
                          className="text-xs"
                        >
                          تلاش مجدد
                        </Button>
                        <Button
                          variant="glass"
                          icon={
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          }
                          onClick={() => onDeleteJob(job.id)}
                          aria-label={`حذف ${job.title}`}
                        />
                      </>
                    )}

                    {(isActive || isDone) && (
                      <Button
                        variant={job.stage === 'ocr_review' ? 'filled' : 'glass'}
                        icon={
                          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        }
                        onClick={() => onOpenJob(job)}
                        className="text-xs"
                      >
                        {job.stage === 'ocr_review'
                          ? 'بازبینی و تایید OCR'
                          : isActive
                            ? 'نمایش زنده مراحل'
                            : 'مشاهده گزارش'}
                      </Button>
                    )}
                  </div>
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}
    </section>
  );
}
