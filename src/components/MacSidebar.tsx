import { useState } from 'react';
import {
  Activity,
  AlertCircle,
  Baby,
  CheckCircle2,
  ChevronDown,
  Clock,
  CreditCard,
  Droplets,
  FlaskConical,
  HeartPulse,
  LayoutGrid,
  LogOut,
  Pill,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Stethoscope,
  Users,
} from 'lucide-react';
import {
  LAB_CATEGORIES,
  type AnalysisJob,
  type TestCategory,
  type UserPublic,
} from '../types/lab';
import { toPersianDigits } from '../utils/formatters';
import type { AppScreen } from './TopBar';

export type FilterMode = 'all' | 'attention' | 'optimal';

interface MacSidebarProps {
  user: UserPublic;
  jobs: AnalysisJob[];
  activeScreen: AppScreen;
  selectedCategory: TestCategory | 'all';
  filterMode: FilterMode;
  onSelectView: (category: TestCategory | 'all', mode: FilterMode) => void;
  onOpenTrisomySection: () => void;
  onOpenQueue: () => void;
  onOpenBilling: () => void;
  onOpenUsers: () => void;
  onOpenSettings: () => void;
  onOpenLogs: () => void;
  onNavigateHome: () => void;
  onLogout: () => void;
}

function getCategoryIcon(category: TestCategory) {
  switch (category) {
    case 'چک‌آپ کامل':
      return <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'غربالگری بارداری و تریزومی':
      return <Baby className="h-4 w-4 shrink-0" aria-hidden="true" />;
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
  user,
  jobs,
  activeScreen,
  selectedCategory,
  filterMode,
  onSelectView,
  onOpenTrisomySection,
  onOpenQueue,
  onOpenBilling,
  onOpenUsers,
  onOpenSettings,
  onOpenLogs,
  onNavigateHome,
  onLogout,
}: MacSidebarProps) {
  const [categoriesExpanded, setCategoriesExpanded] = useState(false);
  const isOperator = user.role === 'operator';

  const categoryCounts: Record<string, number> = {};
  let optimalCount = 0;
  let attentionCount = 0;
  let trisomyCount = 0;
  let activeQueueCount = 0;
  let failedCount = 0;

  for (const job of jobs) {
    if (job.category) {
      categoryCounts[job.category] = (categoryCounts[job.category] || 0) + 1;
    }
    if (
      job.category === 'غربالگری بارداری و تریزومی' ||
      /تریزومی|NIPT|غربالگری.*بارداری/i.test(
        `${job.title} ${job.ai_result?.test_type ?? ''}`
      )
    ) {
      trisomyCount += 1;
    }
    if (job.status === 'pending' || job.status === 'processing') {
      activeQueueCount += 1;
    } else if (job.status === 'failed') {
      failedCount += 1;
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
  }

  const queueBadgeCount = activeQueueCount + failedCount;

  return (
    <aside className="no-print mac-sidebar-vibrancy mac-sidebar-scroll hidden h-full w-[264px] shrink-0 overflow-y-auto rounded-r-[26px] border-l border-white/70 p-4 lg:flex lg:flex-col lg:justify-between">
      <div className="flex flex-1 flex-col justify-between">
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
                activeScreen === 'dashboard' &&
                selectedCategory === 'all' &&
                filterMode === 'all'
                  ? 'bg-white/85 text-teal-800 shadow-[0_2px_8px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]'
                  : 'text-slate-700 hover:bg-white/45'
              }`}
            >
              <span className="flex items-center gap-2">
                <LayoutGrid className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>همه آزمایش‌ها</span>
              </span>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {toPersianDigits(jobs.length)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onSelectView('all', 'optimal')}
              className={`flex min-h-[38px] w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                activeScreen === 'dashboard' &&
                selectedCategory === 'all' &&
                filterMode === 'optimal'
                  ? 'bg-white/85 text-emerald-800 shadow-[0_2px_8px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]'
                  : 'text-slate-700 hover:bg-white/45'
              }`}
            >
              <span className="flex items-center gap-2">
                <CheckCircle2
                  className="h-4 w-4 text-emerald-600"
                  aria-hidden="true"
                />
                <span>وضعیت مطلوب</span>
              </span>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {toPersianDigits(optimalCount)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onSelectView('all', 'attention')}
              className={`flex min-h-[38px] w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                activeScreen === 'dashboard' &&
                selectedCategory === 'all' &&
                filterMode === 'attention'
                  ? 'bg-white/85 text-amber-800 shadow-[0_2px_8px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]'
                  : 'text-slate-700 hover:bg-white/45'
              }`}
            >
              <span className="flex items-center gap-2">
                <AlertCircle
                  className="h-4 w-4 text-amber-600"
                  aria-hidden="true"
                />
                <span>نیازمند پیگیری</span>
              </span>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {toPersianDigits(attentionCount)}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenQueue}
              className={`flex min-h-[38px] w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                activeScreen === 'queue'
                  ? 'bg-white/85 text-teal-800 shadow-[0_2px_8px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]'
                  : 'text-slate-700 hover:bg-white/45'
              }`}
            >
              <span className="flex items-center gap-2">
                <Clock
                  className={`h-4 w-4 ${
                    activeQueueCount > 0 ? 'text-teal-700' : 'text-slate-500'
                  }`}
                  aria-hidden="true"
                />
                <span>صف پردازش آزمایش‌ها</span>
              </span>
              <span
                className={`text-[11px] tabular-nums ${
                  activeQueueCount > 0
                    ? 'font-bold text-teal-800'
                    : failedCount > 0
                      ? 'font-bold text-rose-700'
                      : 'text-slate-500'
                }`}
              >
                {toPersianDigits(queueBadgeCount)}
              </span>
            </button>
          </div>

          {/* Dedicated Pregnancy Trisomy Section */}
          <div className="mt-5 space-y-1">
            <div className="px-2.5 pb-1 text-[11px] font-semibold text-slate-500">
              بخش تخصصی بارداری
            </div>

            <button
              type="button"
              onClick={onOpenTrisomySection}
              className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                activeScreen === 'trisomy'
                  ? 'bg-white/90 text-teal-800 shadow-[0_4px_12px_rgba(15,118,110,0.12),inset_0_1px_0_rgba(255,255,255,0.98)]'
                  : 'text-slate-800 hover:bg-white/50'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Baby className="h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
                <span className="truncate">غربالگری تریزومی بارداری</span>
              </span>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {toPersianDigits(trisomyCount)}
              </span>
            </button>
          </div>

          {/* Expandable / Collapsible Category Source List */}
          <div className="mt-5">
            <button
              type="button"
              aria-expanded={categoriesExpanded}
              onClick={() => setCategoriesExpanded((prev) => !prev)}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-slate-500 transition-colors hover:bg-white/40 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            >
              <span>
                دسته‌بندی آزمایش‌ها
                {!categoriesExpanded && selectedCategory !== 'all'
                  ? ` · ${selectedCategory}`
                  : ''}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform duration-200 ${
                  categoriesExpanded ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {categoriesExpanded && (
              <div className="mt-1 space-y-1">
                {LAB_CATEGORIES.map((category) => {
                  const count = categoryCounts[category] || 0;
                  const active =
                    activeScreen === 'dashboard' &&
                    selectedCategory === category;

                  return (
                    <button
                      key={category}
                      type="button"
                      onClick={() =>
                        onSelectView(active ? 'all' : category, 'all')
                      }
                      className={`flex min-h-[34px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-all whitespace-nowrap ${
                        active
                          ? 'bg-white/85 font-semibold text-teal-800 shadow-[0_2px_8px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]'
                          : 'text-slate-700 hover:bg-white/45'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className={
                            active ? 'text-teal-700' : 'text-slate-500'
                          }
                        >
                          {getCategoryIcon(category)}
                        </span>
                        <span className="truncate">{category}</span>
                      </span>
                      {count > 0 && (
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          {toPersianDigits(count)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Role Section (Operator Clinic Tools OR Patient Billing) + Account Footer */}
        <div className="mt-6 space-y-3 border-t border-white/60 pt-4">
          {isOperator ? (
            <div className="space-y-1">
              <div className="px-2.5 pb-1 text-[11px] font-semibold text-slate-500">
                مدیریت کلینیک
              </div>
              <button
                type="button"
                onClick={onOpenUsers}
                className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                  activeScreen === 'users'
                    ? 'bg-white/90 text-teal-800 shadow-[0_2px_8px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]'
                    : 'text-slate-700 hover:bg-white/45'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Users
                    className={`h-4 w-4 ${
                      activeScreen === 'users' ? 'text-teal-700' : 'text-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  <span>کاربران و بیماران</span>
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenSettings}
                className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                  activeScreen === 'settings'
                    ? 'bg-white/90 text-teal-800 shadow-[0_2px_8px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]'
                    : 'text-slate-700 hover:bg-white/45'
                }`}
              >
                <span className="flex items-center gap-2">
                  <SlidersHorizontal
                    className={`h-4 w-4 ${
                      activeScreen === 'settings'
                        ? 'text-teal-700'
                        : 'text-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  <span>تنظیمات مدل و پرامپت</span>
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenLogs}
                className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                  activeScreen === 'logs'
                    ? 'bg-white/90 text-teal-800 shadow-[0_2px_8px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]'
                    : 'text-slate-700 hover:bg-white/45'
                }`}
              >
                <span className="flex items-center gap-2">
                  <ScrollText
                    className={`h-4 w-4 ${
                      activeScreen === 'logs' ? 'text-teal-700' : 'text-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  <span>لاگ‌ها و عیب‌یابی</span>
                </span>
              </button>
            </div>
          ) : (
            <div className="space-y-1">
              <div className="px-2.5 pb-1 text-[11px] font-semibold text-slate-500">
                اشتراک و تعرفه
              </div>
              <button
                type="button"
                onClick={onOpenBilling}
                className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                  activeScreen === 'billing'
                    ? 'bg-white/90 text-teal-800 shadow-[0_2px_8px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.95)]'
                    : 'text-slate-700 hover:bg-white/45'
                }`}
              >
                <span className="flex items-center gap-2">
                  <CreditCard
                    className={`h-4 w-4 ${
                      activeScreen === 'billing'
                        ? 'text-teal-700'
                        : 'text-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  <span>طرح‌ها و پرداخت</span>
                </span>
                <span
                  className={`text-[11px] tabular-nums ${
                    user.canAnalyze ? 'text-teal-700' : 'text-amber-700'
                  }`}
                >
                  {user.hasActiveUnlimited
                    ? 'نامحدود'
                    : toPersianDigits(user.analysisCredits)}
                </span>
              </button>
            </div>
          )}

          {/* Signed-in User Summary + Sign Out */}
          <div className="lab-glass-well flex items-center justify-between gap-2 rounded-2xl px-3 py-2.5">
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-slate-900">
                {user.fullName}
              </div>
              <div className="truncate text-[11px] text-slate-500">
                {isOperator
                  ? 'اپراتور کلینیک · رایگان'
                  : user.hasActiveUnlimited
                    ? 'بیمار · اشتراک فعال'
                    : `بیمار · ${toPersianDigits(user.analysisCredits)} اعتبار`}
              </div>
            </div>

            <button
              type="button"
              onClick={onLogout}
              aria-label="خروج از حساب"
              title="خروج از حساب"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-white/80 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
