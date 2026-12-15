import type {
  AnalysisJob,
  FactorStatus,
  HealthLabel,
  TrisomyRiskCategory,
} from '../types/lab';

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
  status: 'negative' | 'positive' | 'intermediate' | 'unclear';
  badgeShort: string;
  riskTag: string;
  titleFa: string;
  subtitleFa: string;
  positiveCount: number;
  intermediateCount: number;
  unclearCount: number;
  totalChecked: number;
  textClass: string;
  bgClass: string;
  borderClass: string;
  symbol: string;
}

export function normalizeTrisomyRiskString(raw: unknown): TrisomyRiskCategory {
  const val = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ');
  if (
    val === 'low risk' ||
    val === 'negative' ||
    val === 'screen negative' ||
    val === 'not detected' ||
    val === 'normal' ||
    val === 'کم‌خطر' ||
    val === 'کم خطر' ||
    val === 'منفی'
  ) {
    return 'low_risk';
  }
  if (
    val === 'high risk' ||
    val === 'positive' ||
    val === 'screen positive' ||
    val === 'detected' ||
    val === 'abnormal' ||
    val === 'پرخطر' ||
    val === 'پر خطر' ||
    val === 'مثبت'
  ) {
    return 'high_risk';
  }
  if (
    val === 'intermediate' ||
    val === 'intermediate risk' ||
    val === 'borderline' ||
    val === 'moderate risk' ||
    val === 'medium risk' ||
    val === 'بینابینی' ||
    val === 'ریسک بینابینی' ||
    val === 'خطر متوسط' ||
    val === 'مرزی'
  ) {
    return 'intermediate';
  }
  return 'unclear';
}

export function inferRiskFromNumericRisk(
  numericRisk: string | null | undefined,
  highRiskCutoff?: number
): TrisomyRiskCategory {
  if (!numericRisk) return 'unclear';
  const normalized = String(numericRisk)
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/,/g, '')
    .trim();

  const match = normalized.match(/([<>]=?)?\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)/);
  if (!match) return 'unclear';

  const comparator = match[1] || '';
  const num = Number.parseFloat(match[2]);
  const denom = Number.parseFloat(match[3]);
  if (!Number.isFinite(num) || !Number.isFinite(denom) || num <= 0 || denom <= 0) {
    return 'unclear';
  }

  const effectiveDenom = denom / num;
  if (typeof highRiskCutoff === 'number' && Number.isFinite(highRiskCutoff) && highRiskCutoff > 0) {
    if (comparator.startsWith('<') && effectiveDenom >= highRiskCutoff) {
      return 'low_risk';
    }
    return effectiveDenom <= highRiskCutoff ? 'high_risk' : 'low_risk';
  }

  // Standard FMF / prenatal screening fallback when no single cutoff is provided:
  // <= 1:250 -> High risk; 1:251..1:1000 -> Intermediate; > 1:1000 -> Low risk
  if (comparator.startsWith('<') && effectiveDenom >= 1000) {
    return 'low_risk';
  }
  if (effectiveDenom > 1000) return 'low_risk';
  if (effectiveDenom > 250) return 'intermediate';
  return 'high_risk';
}

export function resolveTrisomyRowRisk(
  row: {
    risk_category?: unknown;
    risk_category_raw?: string | null;
    numeric_risk?: string | null;
    adjusted_risk_raw?: string | null;
    adjusted_risk_denominator?: number | null;
    inconclusive?: boolean;
  },
  highRiskCutoff?: number
): TrisomyRiskCategory {
  if (row.inconclusive) {
    const explicit = normalizeTrisomyRiskString(row.risk_category);
    if (explicit !== 'unclear') return explicit;
    return 'unclear';
  }

  // Priority 1: Explicit lab label or normalized category
  const fromRaw = normalizeTrisomyRiskString(row.risk_category_raw);
  if (fromRaw !== 'unclear') return fromRaw;

  const fromCategory = normalizeTrisomyRiskString(row.risk_category);
  if (fromCategory !== 'unclear') return fromCategory;

  // Priority 2: Numeric adjusted risk ratio (never background risk)
  const riskStr =
    row.adjusted_risk_raw ||
    row.numeric_risk ||
    (typeof row.adjusted_risk_denominator === 'number' &&
    Number.isFinite(row.adjusted_risk_denominator) &&
    row.adjusted_risk_denominator > 0
      ? `1:${row.adjusted_risk_denominator}`
      : null);

  return inferRiskFromNumericRisk(riskStr, highRiskCutoff);
}

export function isNonCfdnaScreeningReport(params: {
  testType?: string | null;
  trisomyType?: string | null;
  fetalFractionPercent?: number | null;
  screeningMethod?: string | null;
}): boolean {
  if (params.screeningMethod === 'cfdna') {
    return false;
  }
  if (
    params.screeningMethod === 'combined_first_trimester' ||
    params.screeningMethod === 'quad_marker'
  ) {
    return true;
  }
  if (params.fetalFractionPercent !== null && params.fetalFractionPercent !== undefined) {
    return false;
  }
  const combined = `${params.testType ?? ''} ${params.trisomyType ?? ''}`.toLowerCase();
  if (/cfdna|nipt|cell[- ]?free|سل‌فری|سل فری/.test(combined)) {
    return false;
  }
  return /nt|double\s*marker|quad\s*marker|combined|sequential|fmf|دابل\s*مارکر|کواد|سه‌ماهه|سه ماهه|ترکیبی|سکوئنشال/.test(
    combined
  );
}

export function filterApplicableUnreadableFields(
  fields: string[] | null | undefined,
  context: {
    testType?: string | null;
    trisomyType?: string | null;
    fetalFractionPercent?: number | null;
    screeningMethod?: string | null;
    resolvedConditions?: Set<string>;
  }
): string[] {
  if (!Array.isArray(fields)) return [];
  const nonCfdna = isNonCfdnaScreeningReport(context);
  return fields.filter((field) => {
    const clean = String(field ?? '').trim();
    if (!clean) return false;
    const lower = clean.toLowerCase();

    if (
      nonCfdna &&
      (lower.includes('fetal_fraction') ||
        lower.includes('fetal_sex') ||
        lower.includes('additional_result'))
    ) {
      return false;
    }

    // If a row's risk_category_raw was flagged unreadable (e.g. main_results[Trisomy 13].risk_category_raw)
    // but its risk was deterministically resolved from numeric_risk, don't flag the whole report unreadable.
    if (lower.includes('risk_category_raw') && context.resolvedConditions) {
      for (const cond of context.resolvedConditions) {
        if (cond && lower.includes(cond.toLowerCase())) {
          return false;
        }
      }
    }

    return true;
  });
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
  const mainRows = Array.isArray(details?.main_results) ? details.main_results : [];
  const additionalRows = Array.isArray(details?.additional_results)
    ? details.additional_results
    : [];
  const allRows = [...mainRows, ...additionalRows];

  let status: 'negative' | 'positive' | 'intermediate' | 'unclear' = 'negative';
  let positiveCount = 0;
  let intermediateCount = 0;
  let negativeCount = 0;
  let unclearCount = 0;

  if (details) {
    const resolvedConditions = new Set<string>();
    const resolvedRisks: TrisomyRiskCategory[] = [];

    for (const r of mainRows) {
      const risk = resolveTrisomyRowRisk(r);
      resolvedRisks.push(risk);
      if (risk !== 'unclear') resolvedConditions.add(r.condition);
    }
    for (const r of additionalRows) {
      const risk = resolveTrisomyRowRisk(r);
      resolvedRisks.push(risk);
      if (risk !== 'unclear') resolvedConditions.add(r.condition);
    }

    positiveCount = resolvedRisks.filter((r) => r === 'high_risk').length;
    intermediateCount = resolvedRisks.filter((r) => r === 'intermediate').length;
    negativeCount = resolvedRisks.filter((r) => r === 'low_risk').length;
    unclearCount = resolvedRisks.filter((r) => r === 'unclear').length;

    const lowFetalFraction =
      typeof details.fetal_fraction_percent === 'number' &&
      details.fetal_fraction_percent < 4.0;
    const applicableUnreadable = filterApplicableUnreadableFields(
      details.unreadable_fields,
      {
        testType: job.ai_result?.test_type,
        trisomyType: job.trisomy_type,
        fetalFractionPercent: details.fetal_fraction_percent,
        screeningMethod: details.screening_method,
        resolvedConditions,
      }
    );
    const hasUnreadable = applicableUnreadable.length > 0;

    // Respect explicit top-level overall classification / final_result first
    const overallNorm = details.overall_screening_classification?.normalized;
    const finalRes = details.final_result;

    if (finalRes === 'positive' || overallNorm === 'high_risk' || positiveCount > 0) {
      status = 'positive';
    } else if (
      finalRes === 'intermediate_risk' ||
      overallNorm === 'intermediate_risk' ||
      intermediateCount > 0
    ) {
      status = 'intermediate';
    } else if (finalRes === 'negative' || overallNorm === 'low_risk') {
      status = details.inconclusive || lowFetalFraction ? 'unclear' : 'negative';
    } else if (
      finalRes === 'not_specified' ||
      details.inconclusive ||
      allRows.length === 0 ||
      unclearCount > 0 ||
      hasUnreadable ||
      lowFetalFraction
    ) {
      status = 'unclear';
    } else {
      status = 'negative';
    }
  } else {
    const factors = Array.isArray(job.ai_result?.factors)
      ? job.ai_result.factors
      : [];
    positiveCount = factors.filter(
      (f) => f.status === 'بالا' || f.status === 'پایین'
    ).length;
    negativeCount = factors.filter((f) => f.status === 'نرمال').length;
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
          ? `${toPersianDigits(positiveCount)} شاخص مثبت (پرخطر)${
              negativeCount > 0
                ? ` و ${toPersianDigits(negativeCount)} شاخص منفی (کم‌خطر)`
                : ''
            } گزارش شده است؛ مشاوره تخصصی پزشک ضروری است.`
          : 'در برگه غربالگری نتیجه مثبت (پرخطر) ثبت شده است؛ بررسی تخصصی پزشک ضروری است.',
      positiveCount,
      intermediateCount,
      unclearCount,
      totalChecked: allRows.length || (job.ai_result?.factors?.length ?? 0),
      textClass: 'text-rose-700',
      bgClass: 'bg-rose-50/90',
      borderClass: 'border-rose-200',
      symbol: '▲',
    };
  }

  if (status === 'intermediate') {
    return {
      status,
      badgeShort: 'بینابینی',
      riskTag: 'ریسک متوسط (Intermediate)',
      titleFa: 'بینابینی (نیازمند بررسی تکمیلی)',
      subtitleFa:
        intermediateCount > 0
          ? `نه منفی قطعی و نه پرخطر: ${toPersianDigits(intermediateCount)} شاخص در محدوده بینابینی (Intermediate)${
              negativeCount > 0
                ? ` و ${toPersianDigits(negativeCount)} شاخص منفی (کم‌خطر)`
                : ''
            } گزارش شده است.`
          : 'نتیجه در محدوده ریسک بینابینی (Intermediate) قرار دارد و نیازمند بررسی پزشک است.',
      positiveCount,
      intermediateCount,
      unclearCount,
      totalChecked: allRows.length || (job.ai_result?.factors?.length ?? 0),
      textClass: 'text-amber-700',
      bgClass: 'bg-amber-50/90',
      borderClass: 'border-amber-200',
      symbol: '◆',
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
      intermediateCount,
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
    intermediateCount,
    unclearCount,
    totalChecked: allRows.length || (job.ai_result?.factors?.length ?? 0),
    textClass: 'text-emerald-700',
    bgClass: 'bg-emerald-50/90',
    borderClass: 'border-emerald-200',
    symbol: '✓',
  };
}
