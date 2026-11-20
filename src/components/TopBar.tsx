import { Button } from 'glisse';
import { FlaskConical, Plus } from 'lucide-react';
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
  | 'settings';

interface TopBarProps {
  currentScreen: AppScreen;
  titleText?: string;
  activeQueueCount?: number;
  onNavigateDashboard: () => void;
  onNavigateTrisomy: () => void;
  onNavigateQueue: () => void;
  onNavigateSettings: () => void;
  onNavigateAdd: () => void;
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
    case 'settings':
      return 'تنظیمات مدل و پرامپت‌ها';
  }
}

export function TopBar({
  currentScreen,
  titleText,
  activeQueueCount = 0,
  onNavigateDashboard,
  onNavigateTrisomy,
  onNavigateQueue,
  onNavigateSettings,
  onNavigateAdd,
}: TopBarProps) {
  const activeTitle = titleText || getDefaultTitle(currentScreen);

  return (
    <header className="no-print relative z-30 shrink-0 rounded-t-[26px] lg:rounded-tr-none border-b border-white/75 bg-white/65 px-4 backdrop-blur-2xl backdrop-saturate-150 shadow-[0_1px_0_rgba(15,23,42,0.05)] sm:px-6 lg:px-7">
      <div className="flex h-16 items-center justify-between gap-4 sm:gap-8">
        {/* Mobile/Tablet Brand Mark + Desktop Unified Window Title */}
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onNavigateDashboard}
            className="flex min-h-[44px] shrink-0 items-center gap-2.5 rounded-xl px-1 text-base font-extrabold tracking-tight text-slate-900 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 lg:hidden"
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

        {/* Mobile/Tablet Clean Navigation Links */}
        <nav className="flex lg:hidden items-center gap-3 sm:gap-4 text-xs sm:text-sm font-medium text-slate-700">
          <button
            type="button"
            onClick={onNavigateDashboard}
            className={`min-h-[44px] whitespace-nowrap shrink-0 px-1 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded ${
              currentScreen === 'dashboard'
                ? 'text-teal-800 font-semibold underline underline-offset-8 decoration-2'
                : ''
            }`}
          >
            داشبورد
          </button>
          <button
            type="button"
            onClick={onNavigateTrisomy}
            className={`min-h-[44px] whitespace-nowrap shrink-0 px-1 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded ${
              currentScreen === 'trisomy'
                ? 'text-teal-800 font-semibold underline underline-offset-8 decoration-2'
                : ''
            }`}
          >
            تریزومی
          </button>
          <button
            type="button"
            onClick={onNavigateQueue}
            className={`min-h-[44px] whitespace-nowrap shrink-0 px-1 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded ${
              currentScreen === 'queue'
                ? 'text-teal-800 font-semibold underline underline-offset-8 decoration-2'
                : ''
            }`}
          >
            صف پردازش
            {activeQueueCount > 0
              ? ` (${toPersianDigits(activeQueueCount)})`
              : ''}
          </button>
          <button
            type="button"
            onClick={onNavigateSettings}
            className={`min-h-[44px] whitespace-nowrap shrink-0 px-1 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded ${
              currentScreen === 'settings'
                ? 'text-teal-800 font-semibold underline underline-offset-8 decoration-2'
                : ''
            }`}
          >
            تنظیمات
          </button>
        </nav>

        {/* Single Primary Action */}
        <div className="flex items-center shrink-0">
          {currentScreen !== 'add' && (
            <Button
              variant="filled"
              icon={<Plus className="h-4 w-4" aria-hidden="true" />}
              onClick={onNavigateAdd}
              className="whitespace-nowrap shrink-0 text-sm"
            >
              افزودن آزمایش
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
