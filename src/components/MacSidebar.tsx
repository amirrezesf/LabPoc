import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Droplets,
  FlaskConical,
  HeartPulse,
  LayoutGrid,
  Pill,
  ShieldCheck,
  Sparkles,
  Stethoscope,
} from 'lucide-react';
import {
  LAB_CATEGORIES,
  type AnalysisJob,
  type TestCategory,
} from '../types/lab';
import { toPersianDigits } from '../utils/formatters';

export type FilterMode = 'all' | 'attention' | 'optimal';

interface MacSidebarProps {
  jobs: AnalysisJob[];
  selectedCategory: TestCategory | 'all';
  filterMode: FilterMode;
  onSelectView: (category: TestCategory | 'all', mode: FilterMode) => void;
  onNavigateHome: () => void;
}

function getCategoryIcon(category: TestCategory) {
  switch (category) {
    case 'چک‌آپ کامل':
      return <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'آزمایش خون (CBC)':
      return <Droplets className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'قند و دیابت':
      return <Activity className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'چربی خون و قلب':
      return <HeartPulse className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'تیروئید و هورمون‌ها':
      return <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'ویتامین‌ها و املاح':
      return <Pill className="h-4 w-4 shrink-0" aria-hidden="true" />;
    default:
      return <Stethoscope className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
}

export function MacSidebar({
  jobs,
  selectedCategory,
  filterMode,
  onSelectView,
  onNavigateHome,
}: MacSidebarProps) {
  const categoryCounts: Record<string, number> = {};
  let optimalCount = 0;
  let attentionCount = 0;
  let scoreSum = 0;
  let scoreCount = 0;

  for (const job of jobs) {
    if (job.category) {
      categoryCounts[job.category] = (categoryCounts[job.category] || 0) + 1;
    }
    const label = job.ai_result?.health_rating?.label;
    if (label === 'عالی' || label === 'خوب') optimalCount += 1;
    if (
      label === 'متوسط' ||
      label === 'ضعیف' ||
      label === 'بحرانی' ||
      job.status === 'failed'
    ) {
      attentionCount += 1;
    }
    const s = job.ai_result?.health_rating?.score;
    if (typeof s === 'number') {
      scoreSum += s;
      scoreCount += 1;
    }
  }

  const avgScore = scoreCount > 0 ? Math.round((scoreSum / scoreCount) * 10) / 10 : null;

  return (
    <aside className="no-print mac-sidebar-vibrancy hidden w-[264px] shrink-0 rounded-r-[26px] border-l border-white/70 p-4 lg:block">
      <div className="flex flex-col justify-between lg:sticky lg:top-8 lg:min-h-[calc(100vh-5rem)]">
      <div>
        {/* macOS Titlebar Window Controls + Wordmark */}
        <div className="flex items-center justify-between px-1.5 pt-1 pb-5">
          <button
            type="button"
            onClick={onNavigateHome}
            className="flex items-center gap-2.5 rounded-xl px-1 py-1 text-base font-extrabold tracking-tight text-slate-900 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-700 text-white shadow-[0_6px_16px_rgba(15,118,110,0.32),inset_0_1px_0_rgba(255,255,255,0.4)]">
              <FlaskConical className="h-4 w-4" aria-hidden="true" />
            </span>
            <span>لب‌پاک</span>
          </button>

          {/* Subtle macOS window control lights */}
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]/85 ring-1 ring-black/10" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]/85 ring-1 ring-black/10" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]/85 ring-1 ring-black/10" />
          </div>
        </div>

        {/* Overview Views */}
        <div className="space-y-1">
          <div className="px-2.5 pb-1 text-[11px] font-semibold text-slate-500">
            نمای کلی
          </div>

          <button
            type="button"
            onClick={() => onSelectView('all', 'all')}
            className={`flex min-h-[38px] w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
              selectedCategory === 'all' && filterMode === 'all'
                ? 'bg-white/85 text-teal-800 shadow-[0_2px_8px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]'
                : 'text-slate-700 hover:bg-white/45'
            }`}
          >
            <span className="flex items-center gap-2">
              <LayoutGrid className="h-4 w-4 text-teal-700" aria-hidden="true" />
              <span>همه آزمایش‌ها</span>
            </span>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {toPersianDigits(jobs.length)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onSelectView('all', 'optimal')}
            className={`flex min-h-[38px] w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
              selectedCategory === 'all' && filterMode === 'optimal'
                ? 'bg-white/85 text-emerald-800 shadow-[0_2px_8px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]'
                : 'text-slate-700 hover:bg-white/45'
            }`}
          >
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              <span>وضعیت مطلوب</span>
            </span>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {toPersianDigits(optimalCount)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onSelectView('all', 'attention')}
            className={`flex min-h-[38px] w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
              selectedCategory === 'all' && filterMode === 'attention'
                ? 'bg-white/85 text-amber-800 shadow-[0_2px_8px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]'
                : 'text-slate-700 hover:bg-white/45'
            }`}
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-amber-600" aria-hidden="true" />
              <span>نیازمند پیگیری</span>
            </span>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {toPersianDigits(attentionCount)}
            </span>
          </button>
        </div>

        {/* Category Source List */}
        <div className="mt-6 space-y-1">
          <div className="px-2.5 pb-1 text-[11px] font-semibold text-slate-500">
            دسته‌بندی آزمایش‌ها
          </div>

          {LAB_CATEGORIES.map((category) => {
            const count = categoryCounts[category] || 0;
            const active = selectedCategory === category;

            return (
              <button
                key={category}
                type="button"
                onClick={() => onSelectView(active ? 'all' : category, 'all')}
                className={`flex min-h-[36px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-all whitespace-nowrap ${
                  active
                    ? 'bg-white/85 font-semibold text-teal-800 shadow-[0_2px_8px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]'
                    : 'text-slate-700 hover:bg-white/45'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className={active ? 'text-teal-700' : 'text-slate-500'}>
                    {getCategoryIcon(category)}
                  </span>
                  <span className="truncate">{category}</span>
                </span>
                {count > 0 && (
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {toPersianDigits(count)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom Health Snapshot Glass Widget */}
      {avgScore !== null && (
        <div className="lab-glass-well mt-6 rounded-2xl p-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-600">میانگین شاخص سلامت</span>
            <span className="font-mono font-bold text-teal-800 tabular-nums">
              {toPersianDigits(avgScore)} / ۱۰
            </span>
          </div>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-900/10">
            <div
              className="h-full rounded-full bg-teal-600 transition-all duration-500"
              style={{ width: `${Math.min(100, avgScore * 10)}%` }}
            />
          </div>
        </div>
      )}
      </div>
    </aside>
  );
}
