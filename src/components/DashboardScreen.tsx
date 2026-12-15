import { useMemo, useState } from 'react';
import {
  Button,
  Menu,
  type MenuEntry,
  SearchField,
  SegmentedControl,
} from 'glisse';
import { GlassCard } from './GlassCard';
import { ScoreRing } from './ScoreRing';
import type { FilterMode } from './MacSidebar';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Clock,
  Filter,
  Plus,
  Sparkles,
} from 'lucide-react';
import {
  LAB_CATEGORIES,
  type AnalysisJob,
  type TestCategory,
} from '../types/lab';
import {
  formatShamsiDate,
  getHealthStyle,
  getTrisomyVerdict,
  isTrisomyAnalysisJob,
  toPersianDigits,
} from '../utils/formatters';

interface DashboardScreenProps {
  isOperator?: boolean;
  jobs: AnalysisJob[];
  loading: boolean;
  selectedCategory: TestCategory | 'all';
  filterMode: FilterMode;
  onCategoryChange: (category: TestCategory | 'all') => void;
  onFilterModeChange: (mode: FilterMode) => void;
  onAddNew: () => void;
  onOpenQueue: () => void;
  onSelectJob: (job: AnalysisJob) => void;
}

export function DashboardScreen({
  isOperator = false,
  jobs,
  loading,
  selectedCategory,
  filterMode,
  onCategoryChange,
  onFilterModeChange,
  onAddNew,
  onOpenQueue,
  onSelectJob,
}: DashboardScreenProps) {
  const [searchQuery, setSearchQuery] = useState('');

  const { categoryCounts, activeQueueCount, failedCount } = useMemo(() => {
    const counts: Record<string, number> = {};
    let active = 0;
    let failed = 0;
    for (const job of jobs) {
      if (job.category) {
        counts[job.category] = (counts[job.category] || 0) + 1;
      }
      if (job.status === 'pending' || job.status === 'processing') {
        active += 1;
      } else if (job.status === 'failed') {
        failed += 1;
      }
    }
    return {
      categoryCounts: counts,
      activeQueueCount: active,
      failedCount: failed,
    };
  }, [jobs]);

  const categoryMenuItems: MenuEntry[] = useMemo(() => {
    const allItem: MenuEntry = {
      label: `همه دسته‌ها (${toPersianDigits(jobs.length)})`,
      icon:
        selectedCategory === 'all' ? (
          <Check className="h-4 w-4 text-teal-700" />
        ) : undefined,
      onSelect: () => onCategoryChange('all'),
    };
    const items: MenuEntry[] = LAB_CATEGORIES.map((category) => {
      const count = categoryCounts[category] || 0;
      return {
        label: count > 0 ? `${category} (${toPersianDigits(count)})` : category,
        icon:
          selectedCategory === category ? (
            <Check className="h-4 w-4 text-teal-700" />
          ) : undefined,
        onSelect: () => onCategoryChange(category),
      };
    });
    return [allItem, 'separator', ...items];
  }, [jobs.length, categoryCounts, selectedCategory, onCategoryChange]);

  const filteredJobs = useMemo(() => {
    return jobs.filter((job) => {
      if (selectedCategory !== 'all' && job.category !== selectedCategory) {
        return false;
      }

      const q = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !q ||
        job.title.toLowerCase().includes(q) ||
        job.category.toLowerCase().includes(q) ||
        (job.ai_result?.test_type ?? '').toLowerCase().includes(q);

      if (!matchesSearch) return false;

      if (filterMode === 'all') return true;
      const label = job.ai_result?.health_rating?.label;
      if (filterMode === 'optimal') {
        return label === 'عالی' || label === 'خوب';
      }
      return (
        label === 'متوسط' ||
        label === 'ضعیف' ||
        label === 'بحرانی' ||
        job.status === 'failed'
      );
    });
  }, [jobs, searchQuery, filterMode, selectedCategory]);

  if (loading) {
    return (
      <div className="px-4 py-8 sm:px-6 lg:px-7">
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {[1, 2, 3, 4].map((item) => (
            <GlassCard
              key={item}
              className="h-40 animate-pulse rounded-2xl p-6"
            >
              <div className="h-5 w-2/3 rounded bg-slate-900/10" />
              <div className="mt-3 h-4 w-1/2 rounded bg-slate-900/5" />
              <div className="mt-8 h-4 w-1/3 rounded bg-slate-900/5" />
            </GlassCard>
          ))}
        </div>
      </div>
    );
  }

  if (jobs.length === 0) {
    return (
      <section className="flex min-h-[calc(100vh-10rem)] flex-col items-center justify-center px-4 py-12 text-center sm:px-6">
        <GlassCard className="w-full max-w-md overflow-hidden rounded-2xl p-6">
          <div
            className="lab-glass-well mx-auto flex h-44 w-full items-center justify-center rounded-xl"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 180 132"
              className="h-32 w-44 overflow-visible"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <defs>
                <linearGradient
                  id="lab-scan-glow"
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop offset="0%" stopColor="#0f766e" stopOpacity="0" />
                  <stop offset="100%" stopColor="#14b8a6" stopOpacity="0.24" />
                </linearGradient>
                <linearGradient
                  id="lab-sheet-fill"
                  x1="0"
                  y1="0"
                  x2="1"
                  y2="1"
                >
                  <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
                  <stop offset="100%" stopColor="#f0fdfa" stopOpacity="0.92" />
                </linearGradient>
                <clipPath id="lab-sheet-clip">
                  <rect x="46" y="18" width="88" height="96" rx="10" />
                </clipPath>
              </defs>

              {/* Corner scanner viewfinder brackets */}
              <path
                d="M34 32V20C34 15.5817 37.5817 12 42 12H54"
                stroke="#0f766e"
                strokeOpacity="0.45"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <path
                d="M146 32V20C146 15.5817 142.418 12 138 12H126"
                stroke="#0f766e"
                strokeOpacity="0.45"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <path
                d="M34 100V112C34 116.418 37.5817 120 42 120H54"
                stroke="#0f766e"
                strokeOpacity="0.45"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <path
                d="M146 100V112C146 116.418 142.418 120 138 120H126"
                stroke="#0f766e"
                strokeOpacity="0.45"
                strokeWidth="2.2"
                strokeLinecap="round"
              />

              {/* Floating Lab Report Sheet */}
              <g className="lab-empty-doc-float">
                <rect
                  x="46"
                  y="18"
                  width="88"
                  height="96"
                  rx="10"
                  fill="url(#lab-sheet-fill)"
                  stroke="#0f766e"
                  strokeOpacity="0.22"
                  strokeWidth="1.5"
                />

                {/* Clinical cross header badge */}
                <rect
                  x="58"
                  y="30"
                  width="18"
                  height="18"
                  rx="5"
                  fill="#0f766e"
                  fillOpacity="0.12"
                />
                <path
                  d="M67 34.5V43.5M62.5 39H71.5"
                  stroke="#0f766e"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />

                {/* Header lines */}
                <rect
                  x="82"
                  y="33"
                  width="38"
                  height="4.5"
                  rx="2.25"
                  fill="#0f172a"
                  fillOpacity="0.22"
                />
                <rect
                  x="82"
                  y="41.5"
                  width="24"
                  height="3.5"
                  rx="1.75"
                  fill="#0f766e"
                  fillOpacity="0.35"
                />

                {/* Divider */}
                <line
                  x1="58"
                  y1="56"
                  x2="122"
                  y2="56"
                  stroke="#0f172a"
                  strokeOpacity="0.08"
                  strokeWidth="1"
                />

                {/* Biomarker rows */}
                <rect
                  x="58"
                  y="64"
                  width="32"
                  height="4"
                  rx="2"
                  fill="#0f172a"
                  fillOpacity="0.16"
                />
                <rect
                  x="102"
                  y="64"
                  width="20"
                  height="4"
                  rx="2"
                  fill="#0f766e"
                  fillOpacity="0.45"
                />

                <rect
                  x="58"
                  y="76"
                  width="38"
                  height="4"
                  rx="2"
                  fill="#0f172a"
                  fillOpacity="0.14"
                />
                <rect
                  x="106"
                  y="76"
                  width="16"
                  height="4"
                  rx="2"
                  fill="#0f766e"
                  fillOpacity="0.32"
                />

                <rect
                  x="58"
                  y="88"
                  width="28"
                  height="4"
                  rx="2"
                  fill="#0f172a"
                  fillOpacity="0.14"
                />
                <rect
                  x="100"
                  y="88"
                  width="22"
                  height="4"
                  rx="2"
                  fill="#0f766e"
                  fillOpacity="0.45"
                />

                {/* Mini pulse line */}
                <path
                  d="M58 102H74L78 96L83 106L87 99L91 102H122"
                  stroke="#0f766e"
                  strokeOpacity="0.5"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {/* Animated OCR Scan Beam clipped inside sheet */}
                <g clipPath="url(#lab-sheet-clip)">
                  <g className="lab-empty-scan-beam">
                    <rect
                      x="46"
                      y="18"
                      width="88"
                      height="20"
                      fill="url(#lab-scan-glow)"
                    />
                    <line
                      x1="46"
                      y1="38"
                      x2="134"
                      y2="38"
                      stroke="#0d9488"
                      strokeWidth="2"
                    />
                  </g>
                </g>
              </g>
            </svg>
          </div>

          <h1 className="mt-6 text-xl font-bold text-slate-900 sm:text-2xl">
            اولین برگه آزمایش خود را ثبت کنید
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
            از برگه آزمایش کاغذی خود عکس بگیرید یا تصویر آن را انتخاب کنید تا متن آن استخراج شده و تحلیل دقیق به زبان ساده فارسی برایتان آماده شود.
          </p>

          <div className="mt-6">
            <Button
              variant="filled"
              icon={<Plus className="h-5 w-5" aria-hidden="true" />}
              onClick={onAddNew}
              className="w-full justify-center"
            >
              افزودن اولین آزمایش
            </Button>
          </div>
        </GlassCard>
      </section>
    );
  }

  return (
    <section className="px-4 py-6 pb-14 sm:px-6 lg:px-7">
      {/* Toolbar Controls Row (highest z-index for Menu dropdown) */}
      <div className="relative z-40 flex flex-col gap-3 border-b border-white/60 pb-5 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-900 lg:hidden">
            همه آزمایش‌ها
          </h1>
          <div className="text-xs font-medium text-slate-600 tabular-nums">
            {toPersianDigits(filteredJobs.length)} از {toPersianDigits(jobs.length)} پرونده
            {selectedCategory !== 'all' ? ` · ${selectedCategory}` : ''}
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="w-full sm:w-56">
            <SearchField
              aria-label="جستجو در عنوان یا نوع آزمایش"
              placeholder="جستجو در آزمایش‌ها..."
              value={searchQuery}
              onValueChange={setSearchQuery}
            />
          </div>

          {/* Glisse Category Dropdown (entire box triggers Menu, z-50 inside z-40) */}
          <Menu
            aria-label="انتخاب دسته‌بندی آزمایش"
            className="lab-category-menu relative z-50 w-full sm:w-auto"
            align="start"
            icon={
              <span className="flex w-full items-center justify-between gap-3 px-3.5 text-xs font-medium text-slate-800 whitespace-nowrap">
                <span className="flex items-center gap-2">
                  <Filter
                    className="h-3.5 w-3.5 shrink-0 text-teal-700"
                    aria-hidden="true"
                  />
                  <span>
                    {selectedCategory === 'all'
                      ? 'همه دسته‌ها'
                      : selectedCategory}
                  </span>
                </span>
                <ChevronDown
                  className="h-4 w-4 shrink-0 text-slate-500"
                  aria-hidden="true"
                />
              </span>
            }
            items={categoryMenuItems}
          />

          {/* Glisse SegmentedControl */}
          <div dir="ltr" className="shrink-0 self-start sm:self-auto">
            <SegmentedControl
              aria-label="فیلتر وضعیت سلامت"
              value={filterMode}
              onValueChange={(v) => onFilterModeChange(v as FilterMode)}
              style={
                {
                  '--lg-tab-width': '84px',
                  '--lg-tab-height': '36px',
                } as React.CSSProperties
              }
              items={[
                { value: 'attention', label: 'پیگیری' },
                { value: 'optimal', label: 'مطلوب' },
                { value: 'all', label: 'همه' },
              ]}
            />
          </div>
        </div>
      </div>

      {/* Compact Live Queue Strip (only shown when tests are processing or failed) */}
      {(activeQueueCount > 0 || failedCount > 0) && (
        <GlassCard interactive className="relative z-0 mt-5 rounded-2xl">
          <button
            type="button"
            onClick={onOpenQueue}
            className="flex w-full items-center justify-between gap-3 rounded-2xl px-4 py-3 text-right text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            <span className="flex items-center gap-2.5 font-semibold text-slate-800">
              <Clock
                className={`h-4 w-4 shrink-0 ${
                  activeQueueCount > 0 ? 'text-teal-700' : 'text-rose-600'
                }`}
                aria-hidden="true"
              />
              <span className="tabular-nums">
                {activeQueueCount > 0
                  ? `${toPersianDigits(activeQueueCount)} آزمایش در صف پردازش و تحلیل زنده است`
                  : `${toPersianDigits(failedCount)} آزمایش نیازمند بررسی یا تلاش مجدد است`}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1 font-semibold text-teal-800">
              <span>مشاهده صف پردازش</span>
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </span>
          </button>
        </GlassCard>
      )}

      {/* Clean, De-crowded Reports Grid */}
      {filteredJobs.length === 0 ? (
        <GlassCard className="relative z-0 mt-6 rounded-2xl p-10 text-center">
          <p className="text-sm font-medium text-slate-700">
            آزمایشی مطابق با فیلتر یا عبارت جستجو پیدا نشد.
          </p>
          <div className="mt-4 flex justify-center">
            <Button
              variant="glass"
              onClick={() => {
                setSearchQuery('');
                onFilterModeChange('all');
                onCategoryChange('all');
              }}
            >
              نمایش همه آزمایش‌ها
            </Button>
          </div>
        </GlassCard>
      ) : (
        <div className="relative z-0 mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
          {filteredJobs.map((job) => {
            const label = job.ai_result?.health_rating?.label;
            const style = getHealthStyle(label);
            const score = job.ai_result?.health_rating?.score;
            const isTrisomy =
              job.status === 'done' && isTrisomyAnalysisJob(job);
            const trisomyVerdict = isTrisomy ? getTrisomyVerdict(job) : null;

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
                  {/* Focal Point 1: Title + Category · Date + Verdict / ScoreRing */}
                  <div className="flex w-full items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-base font-bold text-slate-900 line-clamp-1 group-hover:text-teal-800 transition-colors">
                        {job.title}
                      </h3>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                        <span className="font-medium text-teal-800">
                          {job.category}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatShamsiDate(job.created_at)}</span>
                        {isOperator && job.owner_name && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-slate-700">
                              {job.owner_name}
                            </span>
                          </>
                        )}
                      </div>

                      {/* Focal Point 2: Single-line test type */}
                      <p className="mt-3 text-xs text-slate-600 line-clamp-1">
                        {job.ai_result?.test_type ||
                          (job.stage === 'ocr_review'
                            ? 'متن OCR استخراج شد — منتظر تایید و ویرایش شما'
                            : job.status === 'processing' || job.status === 'pending'
                              ? 'در حال استخراج و تحلیل هوشمند...'
                              : 'گزارش آزمایش پزشکی')}
                      </p>
                    </div>

                    {trisomyVerdict ? (
                      <div
                        className={`flex shrink-0 flex-col items-center justify-center rounded-xl border px-3 py-2 text-center ${trisomyVerdict.bgClass} ${trisomyVerdict.borderClass}`}
                      >
                        <span
                          className={`text-sm font-extrabold ${trisomyVerdict.textClass}`}
                        >
                          {trisomyVerdict.badgeShort}
                        </span>
                        <span className="mt-0.5 text-[10px] font-medium text-slate-600">
                          {trisomyVerdict.riskTag}
                        </span>
                      </div>
                    ) : (
                      typeof score === 'number' && (
                        <ScoreRing score={score} label={label} size="sm" />
                      )
                    )}
                  </div>

                  {/* Focal Point 3: Clear Status + View Action */}
                  <div className="mt-5 flex w-full items-center justify-between border-t border-slate-900/10 pt-3.5 text-xs">
                    {trisomyVerdict ? (
                      <span
                        className={`font-semibold ${trisomyVerdict.textClass}`}
                      >
                        {trisomyVerdict.symbol} نتیجه: {trisomyVerdict.titleFa}
                      </span>
                    ) : job.status === 'done' && label ? (
                      <span className={`font-semibold ${style.textClass}`}>
                        {style.symbol} وضعیت: {label}
                      </span>
                    ) : job.status === 'failed' ? (
                      <span className="font-semibold text-rose-700">
                        ✖ خطا در پردازش
                      </span>
                    ) : job.stage === 'ocr_review' ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700">
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>● منتظر تایید متن OCR</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-teal-800 tabular-nums">
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          در حال پردازش ({toPersianDigits(job.progress)}٪)
                        </span>
                      </span>
                    )}

                    <span className="flex items-center gap-1 font-medium text-slate-600 group-hover:text-teal-800 transition-colors">
                      <span>مشاهده</span>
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
    </section>
  );
}
