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
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  FileText,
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
  toPersianDigits,
} from '../utils/formatters';

interface DashboardScreenProps {
  jobs: AnalysisJob[];
  loading: boolean;
  selectedCategory: TestCategory | 'all';
  filterMode: FilterMode;
  onCategoryChange: (category: TestCategory | 'all') => void;
  onFilterModeChange: (mode: FilterMode) => void;
  onAddNew: () => void;
  onSelectJob: (job: AnalysisJob) => void;
}

export function DashboardScreen({
  jobs,
  loading,
  selectedCategory,
  filterMode,
  onCategoryChange,
  onFilterModeChange,
  onAddNew,
  onSelectJob,
}: DashboardScreenProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [imgError, setImgError] = useState(false);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const job of jobs) {
      if (job.category) {
        counts[job.category] = (counts[job.category] || 0) + 1;
      }
    }
    return counts;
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

  const spotlightJob = useMemo(() => {
    if (selectedCategory !== 'all' || filterMode !== 'all' || searchQuery.trim()) {
      return null;
    }
    return jobs.find((j) => j.status === 'done' && j.ai_result) ?? null;
  }, [jobs, selectedCategory, filterMode, searchQuery]);

  if (loading) {
    return (
      <div className="px-4 py-8 sm:px-6 lg:px-7">
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {[1, 2, 3, 4].map((item) => (
            <GlassCard
              key={item}
              className="h-44 animate-pulse rounded-2xl p-5"
            >
              <div className="h-5 w-2/3 rounded bg-slate-900/10" />
              <div className="mt-3 h-4 w-1/2 rounded bg-slate-900/5" />
              <div className="mt-10 h-4 w-1/3 rounded bg-slate-900/5" />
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
          {!imgError ? (
            <img
              src="/src/assets/images/empty_lab_report_1795093181555.jpg"
              alt="تصویر برگه آزمایش پزشکی"
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="mx-auto aspect-[4/3] w-full rounded-xl object-cover"
            />
          ) : (
            <div className="lab-glass-well mx-auto flex aspect-[4/3] w-full flex-col items-center justify-center rounded-xl text-teal-700">
              <FileText className="h-14 w-14 stroke-[1.5]" aria-hidden="true" />
            </div>
          )}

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

  const spotlightStyle = getHealthStyle(
    spotlightJob?.ai_result?.health_rating?.label
  );
  const spotlightAbnormal =
    spotlightJob?.ai_result?.factors.filter(
      (f) => f.status === 'بالا' || f.status === 'پایین'
    ).length ?? 0;

  return (
    <section className="px-4 py-6 pb-12 sm:px-6 lg:px-7">
      {/* Toolbar Controls Row (highest z-index for Menu dropdown) */}
      <div className="relative z-40 flex flex-col gap-3 border-b border-white/60 pb-5 xl:flex-row xl:items-center xl:justify-between">
        <div className="lg:hidden">
          <h1 className="text-xl font-bold text-slate-900">
            داشبورد آزمایش‌های من
          </h1>
          <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
            {toPersianDigits(jobs.length)} پرونده آزمایش ثبت‌شده
          </p>
        </div>

        <div className="hidden lg:block text-xs font-medium text-slate-600 tabular-nums">
          نمایش {toPersianDigits(filteredJobs.length)} از {toPersianDigits(jobs.length)} پرونده آزمایش
          {selectedCategory !== 'all' ? ` · ${selectedCategory}` : ''}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="w-full sm:w-60">
            <SearchField
              aria-label="جستجو در عنوان یا نوع آزمایش"
              placeholder="جستجو در آزمایش‌ها..."
              value={searchQuery}
              onValueChange={setSearchQuery}
            />
          </div>

          {/* Glisse Category Dropdown (z-50 inside z-40, strictly above grid) */}
          <div className="lab-glass-card relative z-50 flex h-[44px] items-center justify-between gap-2 rounded-2xl pr-3.5 pl-1">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-800 whitespace-nowrap">
              <Filter className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              <span>
                {selectedCategory === 'all' ? 'همه دسته‌ها' : selectedCategory}
              </span>
            </div>
            <Menu
              aria-label="انتخاب دسته‌بندی آزمایش"
              icon={<ChevronDown className="h-4 w-4" />}
              align="start"
              items={categoryMenuItems}
            />
          </div>

          {/* Glisse SegmentedControl */}
          <div dir="ltr" className="shrink-0 self-start sm:self-auto">
            <SegmentedControl
              aria-label="فیلتر وضعیت سلامت"
              value={filterMode}
              onValueChange={(v) => onFilterModeChange(v as FilterMode)}
              style={
                {
                  '--lg-tab-width': '88px',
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

      {/* Featured Latest Report Spotlight (macOS Health Summary Banner) */}
      {spotlightJob && spotlightJob.ai_result && (
        <GlassCard className="relative z-0 mt-6 rounded-2xl p-5 sm:p-6">
          <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-4 sm:gap-5">
              <ScoreRing
                score={spotlightJob.ai_result.health_rating.score}
                label={spotlightJob.ai_result.health_rating.label}
                size="md"
              />

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="font-semibold text-teal-800">
                    آخرین آزمایش بررسی‌شده
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{spotlightJob.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatShamsiDate(spotlightJob.created_at)}</span>
                </div>

                <h2 className="mt-1 text-lg font-bold text-slate-900 sm:text-xl">
                  {spotlightJob.title}
                </h2>

                <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-700 line-clamp-2">
                  {spotlightJob.ai_result.summary_fa}
                </p>

                <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs">
                  <span className={`font-semibold ${spotlightStyle.textClass}`}>
                    {spotlightStyle.symbol} وضعیت:{' '}
                    {spotlightJob.ai_result.health_rating.label}
                  </span>
                  <span aria-hidden="true" className="text-slate-400">
                    ·
                  </span>
                  <span className="text-slate-600 tabular-nums">
                    {toPersianDigits(spotlightJob.ai_result.factors.length)} فاکتور
                    {spotlightAbnormal > 0
                      ? ` (${toPersianDigits(spotlightAbnormal)} مورد خارج از محدوده)`
                      : ' (همه نرمال)'}
                  </span>
                </div>
              </div>
            </div>

            <div className="shrink-0">
              <Button
                variant="glass"
                icon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
                onClick={() => onSelectJob(spotlightJob)}
                className="w-full justify-center md:w-auto"
              >
                مشاهده گزارش
              </Button>
            </div>
          </div>
        </GlassCard>
      )}

      {/* Reports Bento Grid */}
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
        <div className="relative z-0 mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredJobs.map((job) => {
            const label = job.ai_result?.health_rating?.label;
            const style = getHealthStyle(label);
            const score = job.ai_result?.health_rating?.score;
            const factorCount = job.ai_result?.factors?.length ?? 0;

            return (
              <GlassCard
                key={job.id}
                interactive
                className="group rounded-2xl"
              >
                <button
                  type="button"
                  onClick={() => onSelectJob(job)}
                  className="flex h-full w-full flex-col justify-between rounded-2xl p-5 text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  <div className="w-full">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <h3 className="text-base font-bold text-slate-900 line-clamp-1 group-hover:text-teal-800 transition-colors">
                          {job.title}
                        </h3>

                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                          <span className="font-semibold text-teal-800">
                            {job.category}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatShamsiDate(job.created_at)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {toPersianDigits(job.page_count)} صفحه
                          </span>
                        </div>
                      </div>

                      {typeof score === 'number' ? (
                        <ScoreRing score={score} label={label} size="sm" />
                      ) : (
                        <ChevronLeft
                          className="h-5 w-5 shrink-0 text-slate-400 transition-transform group-hover:-translate-x-0.5 group-hover:text-teal-700"
                          aria-hidden="true"
                        />
                      )}
                    </div>

                    <p className="mt-3 text-xs font-semibold text-slate-700 line-clamp-1">
                      {job.ai_result?.test_type ||
                        (job.status === 'processing' || job.status === 'pending'
                          ? 'در حال استخراج و تحلیل هوشمند...'
                          : 'آزمایش پزشکی')}
                    </p>

                    {job.ai_result?.summary_fa && (
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-600 line-clamp-2">
                        {job.ai_result.summary_fa}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex w-full items-center justify-between border-t border-slate-900/10 pt-3 text-xs">
                    {job.status === 'done' && label ? (
                      <>
                        <span className={`font-semibold ${style.textClass}`}>
                          {style.symbol} وضعیت: {label}
                        </span>
                        <span className="flex items-center gap-1 text-slate-600 tabular-nums">
                          <span>{toPersianDigits(factorCount)} فاکتور</span>
                          <ChevronLeft
                            className="h-4 w-4 text-slate-400 transition-transform group-hover:-translate-x-0.5 group-hover:text-teal-700"
                            aria-hidden="true"
                          />
                        </span>
                      </>
                    ) : job.status === 'failed' ? (
                      <span className="font-semibold text-rose-700">
                        ✖ خطا در پردازش — برای بررسی کلیک کنید
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-teal-800">
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          در حال پردازش ({toPersianDigits(job.progress)}٪)
                        </span>
                      </span>
                    )}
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
