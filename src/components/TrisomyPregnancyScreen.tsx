import { useMemo, useState } from 'react';
import { Button } from 'glisse';
import { GlassCard } from './GlassCard';
import {
  Baby,
  ChevronDown,
  ChevronLeft,
  Dna,
  Plus,
} from 'lucide-react';
import type { AnalysisJob } from '../types/lab';
import {
  formatShamsiDate,
  getTrisomyVerdict,
  toPersianDigits,
} from '../utils/formatters';

interface TrisomyPregnancyScreenProps {
  jobs: AnalysisJob[];
  onAddTrisomy: () => void;
  onSelectJob: (job: AnalysisJob) => void;
}

export function TrisomyPregnancyScreen({
  jobs,
  onAddTrisomy,
  onSelectJob,
}: TrisomyPregnancyScreenProps) {
  const [guideOpen, setGuideOpen] = useState(false);

  const doneTrisomyJobs = useMemo(
    () =>
      jobs.filter(
        (j) =>
          j.status === 'done' &&
          (j.category === 'غربالگری بارداری و تریزومی' ||
            /تریزومی|NIPT|غربالگری.*بارداری|سه‌ماهه/i.test(
              `${j.title} ${j.ai_result?.test_type ?? ''}`
            ))
      ),
    [jobs]
  );

  return (
    <section className="px-4 py-6 pb-16 sm:px-6 lg:px-7">
      {/* Header Row */}
      <div className="flex flex-col gap-4 border-b border-white/60 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-teal-800">
            <Baby className="h-4 w-4" aria-hidden="true" />
            <span>بخش تخصصی بارداری</span>
          </div>
          <h1 className="mt-1 text-lg font-bold text-slate-900 sm:text-xl">
            غربالگری تریزومی در بارداری
          </h1>
          <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
            {doneTrisomyJobs.length > 0
              ? `${toPersianDigits(doneTrisomyJobs.length)} آزمایش غربالگری بارداری تکمیل‌شده`
              : 'آزمایش‌های غربالگری سه‌ماهه اول، کواد مارکر و NIPT'}
          </p>
        </div>

        <Button
          variant="filled"
          icon={<Plus className="h-4 w-4" aria-hidden="true" />}
          onClick={onAddTrisomy}
          className="shrink-0 self-start whitespace-nowrap sm:self-auto"
        >
          ثبت برگه تریزومی
        </Button>
      </div>

      {/* Completed Trisomy Tests Grid */}
      {doneTrisomyJobs.length === 0 ? (
        <GlassCard className="mt-6 rounded-2xl p-10 text-center">
          <div className="lab-glass-well mx-auto flex h-14 w-14 items-center justify-center rounded-2xl text-teal-700">
            <Dna className="h-7 w-7" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-bold text-slate-900">
            هنوز آزمایش غربالگری تریزومی تکمیل‌شده‌ای ثبت نشده است
          </h2>
          <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-slate-600">
            تصویر برگه غربالگری سه‌ماهه اول، کواد مارکر یا NIPT خود را ثبت کنید تا پس از پردازش در این بخش نمایش داده شود.
          </p>
          <div className="mt-6 flex justify-center">
            <Button
              variant="filled"
              icon={<Plus className="h-4 w-4" aria-hidden="true" />}
              onClick={onAddTrisomy}
            >
              ثبت اولین برگه تریزومی
            </Button>
          </div>
        </GlassCard>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
          {doneTrisomyJobs.map((job) => {
            const verdict = getTrisomyVerdict(job);

            return (
              <GlassCard
                key={job.id}
                interactive
                className="group rounded-2xl"
              >
                <button
                  type="button"
                  onClick={() => onSelectJob(job)}
                  className="flex h-full w-full flex-col justify-between rounded-2xl p-5 sm:p-6 text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  <div className="flex w-full items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <h2 className="text-base font-bold text-slate-900 line-clamp-1 group-hover:text-teal-800 transition-colors">
                        {job.title}
                      </h2>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                        <span className="font-medium text-teal-800">
                          {job.category}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatShamsiDate(job.created_at)}</span>
                      </div>

                      <p className="mt-3 text-xs text-slate-600 line-clamp-1">
                        {job.trisomy_type ||
                          job.ai_result?.test_type ||
                          'آزمایش غربالگری تریزومی'}
                      </p>
                    </div>

                    <div
                      className={`flex shrink-0 flex-col items-center justify-center rounded-xl border px-3 py-2 text-center ${verdict.bgClass} ${verdict.borderClass}`}
                    >
                      <span className={`text-sm font-extrabold ${verdict.textClass}`}>
                        {verdict.badgeShort}
                      </span>
                      <span className="mt-0.5 text-[10px] font-medium text-slate-600">
                        {verdict.riskTag}
                      </span>
                    </div>
                  </div>

                  <div className="mt-5 flex w-full items-center justify-between border-t border-slate-900/10 pt-3.5 text-xs">
                    <span className={`font-semibold ${verdict.textClass}`}>
                      {verdict.symbol} نتیجه غربالگری: {verdict.titleFa}
                    </span>

                    <span className="flex items-center gap-1 font-medium text-slate-600 group-hover:text-teal-800 transition-colors">
                      <span>مشاهده گزارش</span>
                      <ChevronLeft
                        className="h-4 w-4 transition-transform group-hover:-translate-x-0.5"
                        aria-hidden="true"
                      />
                    </span>
                  </div>
                </button>
              </GlassCard>
            );
          })}
        </div>
      )}

      {/* Guidance Section */}
      <GlassCard className="mt-6 rounded-2xl">
        <button
          type="button"
          aria-expanded={guideOpen}
          onClick={() => setGuideOpen((prev) => !prev)}
          className="flex w-full items-center justify-between gap-3 rounded-2xl px-5 py-4 text-right text-xs font-bold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
        >
          <span>راهنمای سریع غربالگری تریزومی در بارداری</span>
          <ChevronDown
            className={`h-4 w-4 text-slate-500 transition-transform duration-200 ${
              guideOpen ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>

        {guideOpen && (
          <div className="grid grid-cols-1 gap-4 border-t border-slate-900/10 px-5 pt-4 pb-5 text-xs leading-relaxed text-slate-600 md:grid-cols-3">
            <div>
              <div className="font-bold text-teal-800">
                زمان طلایی آزمایش‌ها
              </div>
              <p className="mt-1">
                غربالگری سه‌ماهه اول بین هفته‌های ۱۱ تا ۱۳+۶، کواد مارکر بین هفته ۱۵ تا ۲۰، و NIPT از هفته ۱۰ به بعد انجام می‌شود.
              </p>
            </div>
            <div>
              <div className="font-bold text-teal-800">
                اهمیت کسر جنینی (Fetal Fraction)
              </div>
              <p className="mt-1">
                در آزمایش NIPT سهم DNA جنین در خون مادر معمولاً باید ۴٪ یا بیشتر باشد تا بررسی تریزومی‌های ۲۱، ۱۸ و ۱۳ اعتبار کامل داشته باشد.
              </p>
            </div>
            <div>
              <div className="font-bold text-teal-800">
                تفاوت غربالگری و تشخیص قطعی
              </div>
              <p className="mt-1">
                نتیجه «پرخطر» به معنای نیاز به بررسی تکمیلی است و تشخیص قطعی با نظر متخصص زنان و آزمایش‌های تاییدی انجام می‌شود.
              </p>
            </div>
          </div>
        )}
      </GlassCard>
    </section>
  );
}
