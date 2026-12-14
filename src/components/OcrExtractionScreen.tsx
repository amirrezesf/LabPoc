import { Button } from 'glisse';
import { AuthImage } from './AuthImage';
import { GlassCard } from './GlassCard';
import { AlertTriangle, CheckCircle2, Clock, Loader2 } from 'lucide-react';
import type { AnalysisJob } from '../types/lab';
import { toPersianDigits } from '../utils/formatters';

interface OcrExtractionScreenProps {
  job: AnalysisJob;
  onBackToDashboard: () => void;
}

export function OcrExtractionScreen({
  job,
  onBackToDashboard,
}: OcrExtractionScreenProps) {
  const activePage = Math.min(job.current_page || 1, Math.max(1, job.page_count));
  const completedCount = job.pages.filter(
    (p) => p.status === 'extracted' || p.status === 'skipped'
  ).length;
  const ocrPercent = Math.min(
    100,
    Math.max(8, Math.round((completedCount / Math.max(1, job.page_count)) * 100))
  );

  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (ocrPercent / 100) * circumference;

  return (
    <section className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
      <GlassCard className="rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col items-center text-center">
          {/* Circular SVG Progress */}
          <div className="relative flex h-36 w-36 items-center justify-center">
            <svg className="h-36 w-36 -rotate-90" viewBox="0 0 128 128">
              <circle
                cx="64"
                cy="64"
                r={radius}
                fill="none"
                stroke="#e2e8f0"
                strokeWidth="8"
              />
              <circle
                cx="64"
                cy="64"
                r={radius}
                fill="none"
                stroke="#0f766e"
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                className="transition-all duration-500 ease-out"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-bold text-slate-900 tabular-nums">
                {toPersianDigits(ocrPercent)}٪
              </span>
              <span className="mt-0.5 text-[11px] font-medium text-slate-500">
                استخراج متن
              </span>
            </div>
          </div>

          <h1 className="mt-5 text-xl font-bold text-slate-900 sm:text-2xl">
            {job.title}
          </h1>
          <p className="mt-2 text-sm font-medium text-teal-700">
            صفحه {toPersianDigits(activePage)} از {toPersianDigits(job.page_count)} — در حال استخراج متن و بررسی کیفیت...
          </p>
        </div>

        {/* Per-Page Quality & Extraction List */}
        <div className="mt-8 space-y-3 border-t border-slate-900/10 pt-6">
          <h2 className="text-xs font-semibold text-slate-500">
            وضعیت صفحات برگه آزمایش
          </h2>

          {job.pages.map((page) => {
            const isSkipped = page.status === 'skipped';
            const isDone = page.status === 'extracted';
            const isProcessing = page.status === 'processing';

            return (
              <div
                key={page.pageNumber}
                className={`flex items-start justify-between gap-4 rounded-xl border p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] transition-colors ${
                  isSkipped
                    ? 'border-amber-200/80 bg-amber-50/55'
                    : isDone
                      ? 'border-emerald-200/80 bg-emerald-50/45'
                      : isProcessing
                        ? 'border-teal-200/80 bg-teal-50/45'
                        : 'lab-glass-well'
                }`}
              >
                <div className="flex items-start gap-3">
                  <AuthImage
                    src={page.url}
                    alt={`صفحه ${toPersianDigits(page.pageNumber)}`}
                    className="h-14 w-11 shrink-0 rounded-lg border border-slate-200 object-cover"
                  />
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <span>صفحه {toPersianDigits(page.pageNumber)}</span>
                      {typeof page.qualityScore === 'number' && (
                        <span className="text-xs font-normal text-slate-500 tabular-nums">
                          · وضوح تصویر: {toPersianDigits(page.qualityScore)}٪
                        </span>
                      )}
                    </div>

                    {isSkipped && (
                      <p className="mt-1 text-xs font-medium text-amber-800">
                        هشدار: {page.skipReasonFa || 'کیفیت نامناسب یا غیرآزمایشگاهی — این صفحه نادیده گرفته شد.'}
                      </p>
                    )}
                    {isDone && (
                      <p className="mt-1 text-xs text-emerald-700">
                        متن آزمایش با موفقیت استخراج شد.
                      </p>
                    )}
                    {isProcessing && (
                      <p className="mt-1 text-xs text-teal-700">
                        در حال خواندن مقادیر و اعداد آزمایش...
                      </p>
                    )}
                    {page.status === 'pending' && (
                      <p className="mt-1 text-xs text-slate-500">
                        در صف بررسی کیفیت...
                      </p>
                    )}
                  </div>
                </div>

                <div className="shrink-0 pt-1">
                  {isProcessing && (
                    <Loader2
                      className="h-5 w-5 animate-spin text-teal-700"
                      aria-label="در حال پردازش"
                    />
                  )}
                  {isDone && (
                    <CheckCircle2
                      className="h-5 w-5 text-emerald-600"
                      aria-label="استخراج موفق"
                    />
                  )}
                  {isSkipped && (
                    <AlertTriangle
                      className="h-5 w-5 text-amber-600"
                      aria-label="صفحه رد شد"
                    />
                  )}
                  {page.status === 'pending' && (
                    <Clock
                      className="h-5 w-5 text-slate-400"
                      aria-label="در انتظار"
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-6 flex justify-end border-t border-slate-200/70 pt-4">
          <Button variant="glass" onClick={onBackToDashboard}>
            بازگشت به داشبورد (پردازش در پس‌زمینه ادامه می‌یابد)
          </Button>
        </div>
      </GlassCard>
    </section>
  );
}
