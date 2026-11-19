import type { FactorStatus, HealthLabel } from '../types/lab';

export function toPersianDigits(input: string | number): string {
  const digits = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  return String(input).replace(/\d/g, (d) => digits[Number(d)]);
}

export function formatShamsiDate(isoDate: string): string {
  try {
    const date = new Date(isoDate);
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(date);
  } catch {
    return isoDate;
  }
}

export function formatShamsiTime(isoDate: string): string {
  try {
    const date = new Date(isoDate);
    return new Intl.DateTimeFormat('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return '';
  }
}

export interface HealthStyle {
  textClass: string;
  bgClass: string;
  borderClass: string;
  barClass: string;
  symbol: string;
}

export function getHealthStyle(label?: HealthLabel | null): HealthStyle {
  switch (label) {
    case 'عالی':
      return {
        textClass: 'text-emerald-700',
        bgClass: 'bg-emerald-50',
        borderClass: 'border-emerald-200',
        barClass: 'bg-emerald-600',
        symbol: '●',
      };
    case 'خوب':
      return {
        textClass: 'text-teal-700',
        bgClass: 'bg-teal-50',
        borderClass: 'border-teal-200',
        barClass: 'bg-teal-600',
        symbol: '●',
      };
    case 'متوسط':
      return {
        textClass: 'text-amber-700',
        bgClass: 'bg-amber-50',
        borderClass: 'border-amber-200',
        barClass: 'bg-amber-500',
        symbol: '▲',
      };
    case 'ضعیف':
      return {
        textClass: 'text-orange-700',
        bgClass: 'bg-orange-50',
        borderClass: 'border-orange-200',
        barClass: 'bg-orange-600',
        symbol: '▲',
      };
    case 'بحرانی':
      return {
        textClass: 'text-rose-700',
        bgClass: 'bg-rose-50',
        borderClass: 'border-rose-200',
        barClass: 'bg-rose-600',
        symbol: '✖',
      };
    default:
      return {
        textClass: 'text-slate-600',
        bgClass: 'bg-slate-100',
        borderClass: 'border-slate-200',
        barClass: 'bg-slate-500',
        symbol: '•',
      };
  }
}

export function getFactorStatusStyle(status: FactorStatus): {
  textClass: string;
  bgClass: string;
  symbol: string;
} {
  switch (status) {
    case 'نرمال':
      return {
        textClass: 'text-emerald-700',
        bgClass: 'bg-emerald-50',
        symbol: '✓',
      };
    case 'بالا':
      return {
        textClass: 'text-rose-700',
        bgClass: 'bg-rose-50',
        symbol: '▲',
      };
    case 'پایین':
      return {
        textClass: 'text-amber-700',
        bgClass: 'bg-amber-50',
        symbol: '▼',
      };
    default:
      return {
        textClass: 'text-slate-600',
        bgClass: 'bg-slate-100',
        symbol: '؟',
      };
  }
}
