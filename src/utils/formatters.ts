import type { AnalysisJob, FactorStatus, HealthLabel } from '../types/lab';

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

export interface TrisomyVerdict {
  status: 'negative' | 'positive' | 'unclear';
  badgeShort: string;
  riskTag: string;
  titleFa: string;
  subtitleFa: string;
  positiveCount: number;
  unclearCount: number;
  totalChecked: number;
  textClass: string;
  bgClass: string;
  borderClass: string;
  symbol: string;
}

export function isTrisomyAnalysisJob(job: AnalysisJob): boolean {
  return (
    Boolean(job.ai_result?.trisomy_details) ||
    job.category === 'غربالگری بارداری و تریزومی' ||
    Boolean(job.trisomy_type)
  );
}

export function getTrisomyVerdict(job: AnalysisJob): TrisomyVerdict {
  const details = job.ai_result?.trisomy_details;
  const allRows = [
    ...(details?.main_results ?? []),
    ...(details?.additional_results ?? []),
  ];

  let status: 'negative' | 'positive' | 'unclear' = 'negative';
  let positiveCount = 0;
  let unclearCount = 0;

  if (details && allRows.length > 0) {
    positiveCount = allRows.filter((r) => r.risk_category === 'high_risk').length;
    unclearCount = allRows.filter((r) => r.risk_category === 'unclear').length;
    const lowFetalFraction =
      details.fetal_fraction_percent !== null &&
      details.fetal_fraction_percent < 4.0;
    const hasUnreadable = details.unreadable_fields.length > 0;

    if (positiveCount > 0) {
      status = 'positive';
    } else if (unclearCount > 0 || hasUnreadable || lowFetalFraction) {
      status = 'unclear';
    } else {
      status = 'negative';
    }
  } else {
    const factors = job.ai_result?.factors ?? [];
    positiveCount = factors.filter(
      (f) => f.status === 'بالا' || f.status === 'پایین'
    ).length;
    unclearCount = factors.filter((f) => f.status === 'ناشناخت').length;
    const label = job.ai_result?.health_rating?.label;

    if (positiveCount > 0 || label === 'ضعیف' || label === 'بحرانی') {
      status = 'positive';
    } else if (
      label === 'متوسط' ||
      (factors.length > 0 && unclearCount === factors.length)
    ) {
      status = 'unclear';
    } else {
      status = 'negative';
    }
  }

  if (status === 'positive') {
    return {
      status,
      badgeShort: 'مثبت',
      riskTag: 'پرخطر',
      titleFa: 'مثبت (پرخطر)',
      subtitleFa:
        positiveCount > 0
          ? `${toPersianDigits(positiveCount)} شاخص با ریسک بالا در برگه گزارش شده است؛ مشاوره تخصصی پزشک ضروری است.`
          : 'در برگه غربالگری نتیجه مثبت (پرخطر) ثبت شده است؛ بررسی تخصصی پزشک ضروری است.',
      positiveCount,
      unclearCount,
      totalChecked: allRows.length || (job.ai_result?.factors?.length ?? 0),
      textClass: 'text-rose-700',
      bgClass: 'bg-rose-50/90',
      borderClass: 'border-rose-200',
      symbol: '▲',
    };
  }

  if (status === 'unclear') {
    return {
      status,
      badgeShort: 'نامشخص',
      riskTag: 'نیازمند بررسی',
      titleFa: 'نامشخص / نیازمند بررسی',
      subtitleFa:
        'بخشی از شاخص‌های برگه نامشخص، ناخوانا یا با کسر جنینی پایین ثبت شده است و نیاز به بررسی پزشک دارد.',
      positiveCount,
      unclearCount,
      totalChecked: allRows.length || (job.ai_result?.factors?.length ?? 0),
      textClass: 'text-amber-700',
      bgClass: 'bg-amber-50/90',
      borderClass: 'border-amber-200',
      symbol: '؟',
    };
  }

  return {
    status,
    badgeShort: 'منفی',
    riskTag: 'کم‌خطر',
    titleFa: 'منفی (کم‌خطر)',
    subtitleFa:
      'تمام شاخص‌های بررسی‌شده در این برگه غربالگری منفی (کم‌خطر) گزارش شده‌اند.',
    positiveCount,
    unclearCount,
    totalChecked: allRows.length || (job.ai_result?.factors?.length ?? 0),
    textClass: 'text-emerald-700',
    bgClass: 'bg-emerald-50/90',
    borderClass: 'border-emerald-200',
    symbol: '✓',
  };
}
