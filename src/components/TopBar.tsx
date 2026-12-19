import { useEffect, useState } from 'react';
import { Button } from 'glisse';
import {
  Baby,
  Clock,
  CreditCard,
  FlaskConical,
  LayoutGrid,
  LogOut,
  Menu,
  Plus,
  ScrollText,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import type { UserPublic } from '../types/lab';
import { toPersianDigits } from '../utils/formatters';

export type AppScreen =
  | 'dashboard'
  | 'trisomy'
  | 'queue'
  | 'add'
  | 'ocr'
  | 'ocr_review'
  | 'ai'
  | 'detail'
  | 'billing'
  | 'users'
  | 'settings'
  | 'setup'
  | 'logs';

interface TopBarProps {
  user: UserPublic;
  currentScreen: AppScreen;
  titleText?: string;
  activeQueueCount?: number;
  onNavigateDashboard: () => void;
  onNavigateTrisomy: () => void;
  onNavigateQueue: () => void;
  onNavigateBilling: () => void;
  onNavigateUsers: () => void;
  onNavigateSettings: () => void;
  onNavigateLogs: () => void;
  onNavigateAdd: () => void;
  onLogout: () => void;
}

function getDefaultTitle(screen: AppScreen): string {
  switch (screen) {
    case 'dashboard':
      return 'داشبورد آزمایش‌های من';
    case 'trisomy':
      return 'غربالگری تریزومی در بارداری';
    case 'queue':
      return 'روند و صف پردازش آزمایش‌ها';
    case 'add':
      return 'افزودن نتیجه آزمایش';
    case 'ocr':
      return 'استخراج هوشمند متن';
    case 'ocr_review':
      return 'بازبینی و ویرایش متن OCR';
    case 'ai':
      return 'تحلیل پزشکی آزمایش';
    case 'detail':
      return 'گزارش کامل تحلیل';
    case 'billing':
      return 'تعرفه‌ها و پرداخت هزینه تحلیل';
    case 'users':
      return 'کاربران و بیماران کلینیک';
    case 'settings':
      return 'تنظیمات مدل و پرامپت‌ها';
    case 'setup':
      return 'راه‌اندازی و دانلود مدل OCR';
    case 'logs':
      return 'لاگ‌ها و عیب‌یابی سیستم';
  }
}

export function TopBar({
  user,
  currentScreen,
  titleText,
  activeQueueCount = 0,
  onNavigateDashboard,
  onNavigateTrisomy,
  onNavigateQueue,
  onNavigateBilling,
  onNavigateUsers,
  onNavigateSettings,
  onNavigateLogs,
  onNavigateAdd,
  onLogout,
}: TopBarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const activeTitle = titleText || getDefaultTitle(currentScreen);
  const isOperator = user.role === 'operator';

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [currentScreen]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen]);

  const navItems: Array<{
    key: 'dashboard' | 'trisomy' | 'queue' | 'billing' | 'users' | 'settings' | 'logs';
    shortLabel: string;
    fullLabel: string;
    icon: typeof LayoutGrid;
    active: boolean;
    badgeCount?: number;
    onSelect: () => void;
  }> = [
    {
      key: 'dashboard',
      shortLabel: 'داشبورد',
      fullLabel: 'داشبورد آزمایش‌ها',
      icon: LayoutGrid,
      active: currentScreen === 'dashboard',
      onSelect: onNavigateDashboard,
    },
    {
      key: 'trisomy',
      shortLabel: 'تریزومی',
      fullLabel: 'غربالگری تریزومی بارداری',
      icon: Baby,
      active: currentScreen === 'trisomy',
      onSelect: onNavigateTrisomy,
    },
    {
      key: 'queue',
      shortLabel: 'صف پردازش',
      fullLabel: 'صف پردازش آزمایش‌ها',
      icon: Clock,
      active: currentScreen === 'queue',
      badgeCount: activeQueueCount,
      onSelect: onNavigateQueue,
    },
    ...(isOperator
      ? [
          {
            key: 'users' as const,
            shortLabel: 'کاربران',
            fullLabel: 'کاربران و بیماران کلینیک',
            icon: Users,
            active: currentScreen === 'users',
            onSelect: onNavigateUsers,
          },
          {
            key: 'settings' as const,
            shortLabel: 'تنظیمات',
            fullLabel: 'تنظیمات مدل و پرامپت',
            icon: SlidersHorizontal,
            active: currentScreen === 'settings',
            onSelect: onNavigateSettings,
          },
          {
            key: 'logs' as const,
            shortLabel: 'لاگ‌ها',
            fullLabel: 'لاگ‌ها و عیب‌یابی سیستم',
            icon: ScrollText,
            active: currentScreen === 'logs',
            onSelect: onNavigateLogs,
          },
        ]
      : [
          {
            key: 'billing' as const,
            shortLabel: 'تعرفه‌ها',
            fullLabel: 'طرح‌ها و پرداخت تحلیل',
            icon: CreditCard,
            active: currentScreen === 'billing',
            badgeCount: user.hasActiveUnlimited ? undefined : user.analysisCredits,
            onSelect: onNavigateBilling,
          },
        ]),
  ];

  const handleMobileNavigate = (fn: () => void) => {
    setMobileMenuOpen(false);
    fn();
  };

  return (
    <header
      className={`no-print relative shrink-0 rounded-t-[26px] lg:rounded-tr-none border-b border-white/75 bg-white/70 px-3 backdrop-blur-2xl backdrop-saturate-150 shadow-[0_1px_0_rgba(15,23,42,0.05)] sm:px-6 lg:px-7 ${
        mobileMenuOpen ? 'z-[70]' : 'z-30'
      }`}
    >
      {/* Mobile Drawer Backdrop Scrim */}
      {mobileMenuOpen && (
        <div
          aria-hidden="true"
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-10 bg-slate-950/15 backdrop-blur-[2px] md:hidden"
        />
      )}

      <div className="relative z-20 flex h-14 items-center justify-between gap-3 sm:h-16 sm:gap-6 lg:gap-8">
        {/* Zone 1: Mobile Menu Trigger + Wordmark (< lg) OR Desktop Title (>= lg) */}
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
          <button
            type="button"
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-top-nav-drawer"
            aria-label={mobileMenuOpen ? 'بستن منوی ناوبری' : 'باز کردن منوی ناوبری'}
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 md:hidden ${
              mobileMenuOpen
                ? 'bg-teal-700 text-white shadow-sm'
                : 'text-slate-700 hover:bg-white/70 hover:text-slate-900'
            }`}
          >
            {mobileMenuOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Menu className="h-5 w-5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => handleMobileNavigate(onNavigateDashboard)}
            className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl px-1 text-base font-extrabold tracking-tight text-slate-900 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 lg:hidden"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-700 text-white shadow-[0_4px_12px_rgba(15,118,110,0.3)]">
              <FlaskConical className="h-4 w-4" aria-hidden="true" />
            </span>
            <span>لب‌پاک</span>
          </button>

          <h2 className="hidden truncate text-base font-bold text-slate-900 lg:block">
            {activeTitle}
          </h2>
        </div>

        {/* Zone 2: Tablet Single-Row Text Navigation (md .. lg) */}
        <nav
          aria-label="ناوبری اصلی"
          className="hidden md:flex lg:hidden items-center gap-4 text-sm font-medium text-slate-600"
        >
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={item.onSelect}
              className={`relative flex min-h-[44px] items-center gap-1.5 px-1 whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded ${
                item.active ? 'text-teal-800 font-semibold' : ''
              }`}
            >
              <span>{item.shortLabel}</span>
              {typeof item.badgeCount === 'number' && item.badgeCount > 0 ? (
                <span className="text-xs font-bold text-teal-700 tabular-nums">
                  ({toPersianDigits(item.badgeCount)})
                </span>
              ) : null}
              {item.active && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-1 bottom-1.5 h-0.5 rounded-full bg-teal-700"
                />
              )}
            </button>
          ))}
        </nav>

        {/* Zone 3: Tablet Logout + Primary Action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onLogout}
            aria-label="خروج از حساب کاربری"
            title="خروج از حساب کاربری"
            className="hidden md:flex lg:hidden h-10 w-10 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-white/70 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>

          {currentScreen !== 'add' && (
            <Button
              variant="filled"
              icon={<Plus className="h-4 w-4" aria-hidden="true" />}
              onClick={() => handleMobileNavigate(onNavigateAdd)}
              className="whitespace-nowrap shrink-0 text-xs sm:text-sm"
            >
              <span className="sm:hidden">افزودن</span>
              <span className="hidden sm:inline">افزودن آزمایش</span>
            </Button>
          )}
        </div>
      </div>

      {/* Mobile Navigation Drawer (< md) */}
      {mobileMenuOpen && (
        <nav
          id="mobile-top-nav-drawer"
          aria-label="منوی موبایل"
          className="absolute inset-x-3 top-[calc(100%+8px)] z-30 rounded-2xl border border-slate-200 bg-white opacity-100 p-2 shadow-[0_20px_48px_-12px_rgba(15,23,42,0.28)] md:hidden"
        >
          <div className="divide-y divide-slate-100">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleMobileNavigate(item.onSelect)}
                  className={`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-right text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                    item.active
                      ? 'bg-teal-50 font-bold text-teal-900'
                      : 'font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        item.active ? 'text-teal-700' : 'text-slate-500'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.fullLabel}</span>
                  </span>

                  {typeof item.badgeCount === 'number' && item.badgeCount > 0 ? (
                    <span className="text-xs font-bold text-teal-800 tabular-nums">
                      {toPersianDigits(item.badgeCount)}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="mt-2 flex items-center justify-between border-t border-slate-100 px-3 py-2.5">
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-slate-900">
                {user.fullName}
              </div>
              <div className="text-[11px] text-slate-500">
                {isOperator
                  ? 'اپراتور کلینیک · رایگان'
                  : user.hasActiveUnlimited
                    ? 'بیمار · اشتراک نامحدود'
                    : `بیمار · ${toPersianDigits(user.analysisCredits)} اعتبار`}
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleMobileNavigate(onLogout)}
              className="flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>خروج</span>
            </button>
          </div>
        </nav>
      )}
    </header>
  );
}
