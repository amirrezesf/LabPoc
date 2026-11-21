import { useMemo, useState } from 'react';
import {
  Button,
  Menu,
  type MenuEntry,
  SegmentedControl,
} from 'glisse';
import { GlassCard } from './GlassCard';
import { ScoreRing } from './ScoreRing';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Dna,
  FileEdit,
  FileText,
  HelpCircle,
  MoreHorizontal,
  Printer,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { AnalysisJob, TrisomyRiskCategory } from '../types/lab';
import {
  filterApplicableUnreadableFields,
  formatShamsiDate,
  formatShamsiTime,
  getFactorStatusStyle,
  getHealthStyle,
  getTrisomyVerdict,
  isNonCfdnaScreeningReport,
  isTrisomyAnalysisJob,
  resolveTrisomyRowRisk,
  toPersianDigits,
} from '../utils/formatters';

interface ResultDetailScreenProps {
  job: AnalysisJob;
  onBack: () => void;
  onRetry: (jobId: string) => void;
  onEditOcr?: (job: AnalysisJob) => void;
  onDelete: (jobId: string) => Promise<void>;
}

type FactorFilter = 'all' | 'abnormal' | 'normal';

function getSignificanceBadge(sig?: string): {
  label: string;
  className: string;
} | null {
  switch ((sig || '').toLowerCase()) {
    case 'major':
      return {
        label: 'اهمیت بالینی بالا',
        className: 'bg-rose-100/90 text-rose-800',
      };
    case 'mild':
      return {
        label: 'تغییر خفیف',
        className: 'bg-amber-100/90 text-amber-800',
      };
    case 'borderline':
      return {
        label: 'مرزی',
        className: 'bg-slate-200/80 text-slate-700',
      };
    case 'minor':
      return {
        label: 'یافته جزئی',
        className: 'bg-slate-100 text-slate-600',
      };
    default:
      return null;
  }
}

function getNumericRangeIndicator(
  rawValue: string,
  min?: number | null,
  max?: number | null
): { percent: number; outOfRange: boolean } | null {
  if (typeof min !== 'number' || typeof max !== 'number' || max <= min) {
    return null;
  }
  const normalized = rawValue.replace(/[۰-۹]/g, (d) =>
    String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
  );
  const val = Number.parseFloat(normalized);
  if (!Number.isFinite(val)) return null;

  const span = max - min;
  const viewMin = min - span * 0.25;
  const viewMax = max + span * 0.25;
  const pct = ((val - viewMin) / (viewMax - viewMin)) * 100;
  return {
    percent: Math.max(4, Math.min(96, pct)),
    outOfRange: val < min || val > max,
  };
}

function getTrisomyRiskBadge(risk: TrisomyRiskCategory): {
  label: string;
  className: string;
} {
  if (risk === 'low_risk') {
    return {
      label: 'منفی (کم‌خطر)',
      className: 'bg-emerald-100/90 text-emerald-800',
    };
  }
  if (risk === 'high_risk') {
    return {
      label: 'مثبت (پرخطر)',
      className: 'bg-rose-100/90 text-rose-800',
    };
  }
  if (risk === 'intermediate') {
    return {
      label: 'بینابینی (ریسک مرزی)',
      className: 'bg-amber-100/90 text-amber-800',
    };
  }
  return {
    label: 'نامشخص / نیازمند بررسی',
    className: 'bg-amber-100/90 text-amber-800',
  };
}

function formatFactorDisplayValue(
  factor: { name: string; value: string; status: string },
  isTrisomy: boolean
): { text: string; isPersian: boolean } {
  const raw = String(factor.value ?? '').trim();
  const hasVerdict =
    raw.includes('منفی') || raw.includes('مثبت') || raw.includes('نامشخص');

  if (!isTrisomy || hasVerdict) {
    return { text: raw, isPersian: /[\u0600-\u06FF]/.test(raw) };
  }

  const lowerName = factor.name.toLowerCase();
  const isQuantitativeMeasure =
    /fetal\s*fraction|cfdna\s*%|کسر\s*جنینی|fetal\s*sex|جنسیت|papp-?a|hcg|mom|crl|nuchal|nt\b|سن\s*بارداری/.test(
      lowerName
    );
  if (isQuantitativeMeasure) {
    return { text: raw, isPersian: /[\u0600-\u06FF]/.test(raw) };
  }

  const verdict =
    factor.status === 'نرمال'
      ? 'منفی (کم‌خطر)'
      : factor.status === 'بالا' || factor.status === 'پایین'
        ? 'مثبت (پرخطر)'
        : 'نامشخص';

  if (!raw || raw === 'کم‌خطر' || raw === 'کم خطر' || raw === 'پرخطر' || raw === 'پر خطر') {
    return { text: verdict, isPersian: true };
  }

  return { text: `${verdict} · ${raw}`, isPersian: true };
}

export function ResultDetailScreen({
  job,
  onBack,
  onRetry,
  onEditOcr,
  onDelete,
}: ResultDetailScreenProps) {
  const [expandedIndex, setExpandedIndex] = useState<number | null>(0);
  const [factorFilter, setFactorFilter] = useState<FactorFilter>('all');
  const [showOcrText, setShowOcrText] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const ai = job.ai_result;
  const isTrisomy = isTrisomyAnalysisJob(job);
  const trisomyVerdict = isTrisomy && ai ? getTrisomyVerdict(job) : null;
  const isNonCfdna = isNonCfdnaScreeningReport({
    testType: ai?.test_type,
    trisomyType: job.trisomy_type,
    fetalFractionPercent: ai?.trisomy_details?.fetal_fraction_percent,
  });
  const visibleUnreadableFields = useMemo(() => {
    const td = ai?.trisomy_details;
    if (!td) return [];
    const resolvedConditions = new Set<string>();
    for (const r of td.main_results) {
      if (resolveTrisomyRowRisk(r) !== 'unclear') resolvedConditions.add(r.condition);
    }
    for (const r of td.additional_results) {
      if (resolveTrisomyRowRisk(r) !== 'unclear') resolvedConditions.add(r.condition);
    }
    return filterApplicableUnreadableFields(td.unreadable_fields, {
      testType: ai?.test_type,
      trisomyType: job.trisomy_type,
      fetalFractionPercent: td.fetal_fraction_percent,
      resolvedConditions,
    });
  }, [ai, job.trisomy_type]);
  const rating = ai?.health_rating;
  const healthStyle = getHealthStyle(rating?.label);

  const factors = ai?.factors ?? [];
  const abnormalCount = useMemo(
    () =>
      factors.filter((f) => f.status === 'بالا' || f.status === 'پایین').length,
    [factors]
  );

  const filteredFactors = useMemo(() => {
    if (factorFilter === 'all') return factors;
    if (factorFilter === 'abnormal') {
      return factors.filter((f) => f.status === 'بالا' || f.status === 'پایین');
    }
    return factors.filter((f) => f.status === 'نرمال');
  }, [factors, factorFilter]);

  const tagEntries = Object.entries(ai?.tags ?? {});

  const actionMenuItems: MenuEntry[] = useMemo(
    () => [
      ...(onEditOcr && (job.ocr_text?.trim() || job.pages.length > 0)
        ? [
            {
              label: 'ویرایش متن OCR و تحلیل مجدد',
              icon: <FileEdit className="h-4 w-4" />,
              onSelect: () => onEditOcr(job),
            },
          ]
        : []),
      {
        label: 'استخراج مجدد OCR و تحلیل',
        icon: <RotateCcw className="h-4 w-4" />,
        onSelect: () => onRetry(job.id),
      },
      {
        label: 'خروجی PDF / چاپ',
        icon: <Printer className="h-4 w-4" />,
        onSelect: () => window.print(),
      },
      'separator',
      {
        label: 'حذف پرونده آزمایش',
        icon: <Trash2 className="h-4 w-4" />,
        destructive: true,
        onSelect: () => setConfirmDeleteOpen(true),
      },
    ],
    [job, onEditOcr, onRetry]
  );

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await onDelete(job.id);
    } finally {
      setDeleting(false);
      setConfirmDeleteOpen(false);
    }
  };

  return (
    <section className="px-4 py-6 pb-16 sm:px-6 lg:px-7">
      {/* Top Action & Breadcrumb Row */}
      <div className="no-print relative z-40 mb-5 flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="glass"
          icon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
          onClick={onBack}
        >
          بازگشت به داشبورد
        </Button>

        <div className="relative z-50 flex items-center gap-2.5">
          <Button
            variant="glass"
            icon={<Printer className="h-4 w-4" aria-hidden="true" />}
            onClick={() => window.print()}
          >
            خروجی PDF
          </Button>

          <Menu
            aria-label="گزینه‌های پرونده آزمایش"
            icon={<MoreHorizontal className="h-4 w-4" />}
            align="start"
            items={actionMenuItems}
          />
        </div>
      </div>

      {ai ? (
        <div className="relative z-0 grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Right Sticky macOS Inspector Column */}
          <aside className="space-y-5 xl:col-span-4">
            <GlassCard className="rounded-2xl p-6 xl:sticky xl:top-6">
              <div className="border-b border-slate-900/10 pb-5">
                <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
                  {job.title}
                </h1>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                  <span className="font-semibold text-teal-800">{job.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatShamsiDate(job.created_at)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    ساعت {formatShamsiTime(job.created_at)}
                  </span>
                </div>
                <p className="mt-1.5 text-xs font-medium text-slate-600">
                  {ai.test_type || 'آزمایش پزشکی'} · {toPersianDigits(job.page_count)} صفحه
                </p>
                {ai.test_categories && ai.test_categories.length > 0 && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    بخش‌ها: {ai.test_categories.join(' · ')}
                  </p>
                )}
              </div>

              {/* Screening Verdict (Trisomy) OR Overall Score Gauge (General Labs) */}
              {trisomyVerdict ? (
                <div className="mt-5 flex flex-col items-center text-center">
                  <div
                    className={`flex w-full flex-col items-center rounded-2xl border p-5 ${trisomyVerdict.bgClass} ${trisomyVerdict.borderClass}`}
                  >
                    <div
                      className={`flex h-14 w-14 items-center justify-center rounded-2xl bg-white/85 shadow-sm ${trisomyVerdict.textClass}`}
                    >
                      {trisomyVerdict.status === 'positive' ||
                      trisomyVerdict.status === 'intermediate' ? (
                        <AlertTriangle className="h-7 w-7" aria-hidden="true" />
                      ) : trisomyVerdict.status === 'unclear' ? (
                        <HelpCircle className="h-7 w-7" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="h-7 w-7" aria-hidden="true" />
                      )}
                    </div>

                    <div className="mt-3 text-[11px] font-semibold text-slate-500">
                      نتیجه کلی غربالگری تریزومی
                    </div>
                    <div
                      className={`mt-1 text-xl font-extrabold ${trisomyVerdict.textClass}`}
                    >
                      {trisomyVerdict.titleFa}
                    </div>
                  </div>

                  <p className="mt-3.5 text-sm leading-relaxed text-slate-700">
                    {trisomyVerdict.subtitleFa}
                  </p>

                  {ai.trisomy_details && (
                    <div className="mt-4 w-full space-y-2 border-t border-slate-900/10 pt-3 text-xs text-slate-600">
                      {ai.trisomy_details.fetal_fraction_percent !== null && (
                        <div className="flex items-center justify-between">
                          <span>کسر جنینی (Fetal Fraction)</span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {toPersianDigits(ai.trisomy_details.fetal_fraction_percent)}٪
                          </span>
                        </div>
                      )}
                      {ai.trisomy_details.fetal_sex && (
                        <div className="flex items-center justify-between">
                          <span>جنسیت گزارش‌شده</span>
                          <span className="font-semibold text-slate-900">
                            {ai.trisomy_details.fetal_sex === 'Female'
                              ? 'دختر (Female)'
                              : 'پسر (Male)'}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                rating && (
                  <div className="mt-5 flex flex-col items-center text-center">
                    <ScoreRing
                      score={rating.score}
                      label={rating.label}
                      size="lg"
                    />

                    <div
                      className={`mt-4 inline-flex items-center gap-2 rounded-xl border px-3.5 py-1.5 text-xs font-bold ${healthStyle.bgClass} ${healthStyle.borderClass} ${healthStyle.textClass}`}
                    >
                      <span>{healthStyle.symbol}</span>
                      <span>وضعیت کلی: {rating.label}</span>
                    </div>

                    <p className="mt-3.5 text-sm leading-relaxed text-slate-700">
                      {rating.reasoning}
                    </p>

                    {typeof job.dart_health_score === 'number' && (
                      <div className="mt-4 flex w-full items-center justify-between border-t border-slate-900/10 pt-3 text-xs text-slate-600">
                        <span>شاخص بالینی استاندارد</span>
                        <span className="font-mono font-semibold text-slate-800 tabular-nums">
                          {toPersianDigits(job.dart_health_score)} / ۵
                        </span>
                      </div>
                    )}
                  </div>
                )
              )}

              {/* Organ / System Tags inside Inspector */}
              {tagEntries.length > 0 && (
                <div className="mt-6 border-t border-slate-900/10 pt-5">
                  <h2 className="text-xs font-semibold text-slate-500">
                    ارزیابی بخش‌های بدن
                  </h2>
                  <div className="mt-3 grid grid-cols-2 gap-2.5">
                    {tagEntries.map(([category, label]) => {
                      const tagStyle = getHealthStyle(label);
                      return (
                        <div
                          key={category}
                          className="lab-glass-well flex flex-col justify-between rounded-xl p-3"
                        >
                          <span className="text-[11px] font-medium text-slate-600">
                            {category}
                          </span>
                          <span
                            className={`mt-1.5 text-xs font-bold ${tagStyle.textClass}`}
                          >
                            {tagStyle.symbol} {label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </GlassCard>
          </aside>

          {/* Left Main Workspace Column */}
          <div className="space-y-6 xl:col-span-8">
            {/* AI Summary & Possible Reasons */}
            <GlassCard className="rounded-2xl p-6">
              <h2 className="text-xs font-semibold text-slate-500">
                خلاصه تحلیل هوشمند
              </h2>
              <p className="mt-2.5 text-base leading-relaxed text-slate-800">
                {ai.summary_fa}
              </p>

              {ai.possible_reasons.length > 0 && (
                <div className="mt-5 border-t border-slate-900/10 pt-4">
                  <h3 className="text-xs font-semibold text-slate-500">
                    دلایل رایج تجویز این آزمایش
                  </h3>
                  <ul className="mt-2.5 space-y-1.5 text-sm text-slate-700">
                    {ai.possible_reasons.map((reason, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-600" />
                        <span>{reason}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </GlassCard>

            {/* Structured cfDNA / Trisomy Details Card */}
            {ai.trisomy_details && (
              <GlassCard className="rounded-2xl p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/10 pb-4">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <Dna className="h-4 w-4 text-teal-700" aria-hidden="true" />
                    <span>
                      {isNonCfdna
                        ? `داده‌های ساختاریافته ${job.trisomy_type || 'غربالگری تریزومی'}`
                        : 'داده‌های ساختاریافته غربالگری تریزومی (cfDNA / NIPT)'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    {ai.trisomy_details.fetal_fraction_percent !== null && (
                      <span
                        className={`rounded-lg px-2.5 py-1 font-semibold tabular-nums ${
                          ai.trisomy_details.fetal_fraction_percent < 4
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-teal-50 text-teal-800'
                        }`}
                      >
                        کسر جنینی: {toPersianDigits(ai.trisomy_details.fetal_fraction_percent)}٪
                      </span>
                    )}
                    {ai.trisomy_details.fetal_sex && (
                      <span className="rounded-lg bg-white/80 px-2.5 py-1 font-semibold text-slate-700">
                        جنسیت گزارش‌شده:{' '}
                        {ai.trisomy_details.fetal_sex === 'Female'
                          ? 'دختر (Female)'
                          : 'پسر (Male)'}
                      </span>
                    )}
                  </div>
                </div>

                {ai.trisomy_details.main_results.length > 0 && (
                  <div className="mt-4 space-y-2">
                    <h3 className="text-xs font-semibold text-slate-500">
                      نتایج اصلی کروموزومی
                    </h3>
                    <div className="divide-y divide-slate-900/10 rounded-xl border border-white/75 bg-white/45">
                      {ai.trisomy_details.main_results.map((item, idx) => {
                        const badge = getTrisomyRiskBadge(resolveTrisomyRowRisk(item));
                        return (
                          <div
                            key={`${item.condition}-${idx}`}
                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                          >
                            <div className="min-w-0">
                              <div dir="auto" className="font-bold text-slate-900">
                                {item.condition}
                                {item.disease_name ? ` — ${item.disease_name}` : ''}
                              </div>
                              {item.risk_category_raw && (
                                <div dir="ltr" className="mt-0.5 text-[11px] text-slate-500">
                                  گزارش آزمایشگاه: {item.risk_category_raw}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-2.5 shrink-0">
                              {item.numeric_risk && (
                                <span
                                  dir="ltr"
                                  className="font-mono font-semibold text-slate-700 tabular-nums"
                                >
                                  {item.numeric_risk}
                                </span>
                              )}
                              <span
                                className={`rounded-md px-2.5 py-1 text-[11px] font-bold ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {ai.trisomy_details.additional_results.length > 0 && (
                  <div className="mt-4 space-y-2">
                    <h3 className="text-xs font-semibold text-slate-500">
                      سایر کروموزوم‌ها و بررسی‌های تکمیلی
                    </h3>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {ai.trisomy_details.additional_results.map((item, idx) => {
                        const badge = getTrisomyRiskBadge(resolveTrisomyRowRisk(item));
                        return (
                          <div
                            key={`${item.condition}-${idx}`}
                            className="lab-glass-well flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs"
                          >
                            <span dir="auto" className="font-semibold text-slate-800">
                              {item.condition}
                            </span>
                            <span
                              className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {(visibleUnreadableFields.length > 0 ||
                  ai.trisomy_details.notes.length > 0) && (
                  <div className="mt-4 space-y-2 border-t border-slate-900/10 pt-3 text-xs">
                    {visibleUnreadableFields.length > 0 && (
                      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-amber-900">
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                          aria-hidden="true"
                        />
                        <span>
                          فیلدهای ناخوانا یا ناقص در تصویر:{' '}
                          <span dir="ltr" className="font-mono font-semibold">
                            {visibleUnreadableFields.join(', ')}
                          </span>
                        </span>
                      </div>
                    )}
                    {ai.trisomy_details.notes.length > 0 && (
                      <div className="lab-glass-well rounded-xl px-3.5 py-2.5 text-slate-700">
                        <span className="font-bold text-slate-900">یادداشت‌های برگه: </span>
                        <span>{ai.trisomy_details.notes.join(' · ')}</span>
                      </div>
                    )}
                  </div>
                )}
              </GlassCard>
            )}

            {/* Factors List */}
            <GlassCard className="rounded-2xl p-6">
              <div className="flex flex-col gap-4 border-b border-slate-900/10 pb-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    فهرست فاکتورهای آزمایش
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
                    {toPersianDigits(factors.length)} فاکتور بررسی‌شده ·{' '}
                    {toPersianDigits(abnormalCount)} مورد خارج از محدوده مرجع
                  </p>
                </div>

                <div dir="ltr" className="no-print self-start">
                  <SegmentedControl
                    aria-label="فیلتر فاکتورها"
                    value={factorFilter}
                    onValueChange={(v) => setFactorFilter(v as FactorFilter)}
                    style={
                      {
                        '--lg-tab-width': '104px',
                        '--lg-tab-height': '36px',
                      } as React.CSSProperties
                    }
                    items={[
                      { value: 'normal', label: 'نرمال' },
                      {
                        value: 'abnormal',
                        label: `غیرنرمال (${toPersianDigits(abnormalCount)})`,
                      },
                      {
                        value: 'all',
                        label: `همه (${toPersianDigits(factors.length)})`,
                      },
                    ]}
                  />
                </div>
              </div>

              <div className="mt-4 divide-y divide-slate-900/10">
                {filteredFactors.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">
                    موردی در این دسته‌بندی وجود ندارد.
                  </p>
                ) : (
                  filteredFactors.map((factor, idx) => {
                    const fStyle = getFactorStatusStyle(factor.status);
                    const sigBadge = getSignificanceBadge(
                      factor.clinical_significance
                    );
                    const rangeIndicator = getNumericRangeIndicator(
                      factor.value,
                      factor.reference_min,
                      factor.reference_max
                    );
                    const isExpanded = expandedIndex === idx;
                    const displayVal = formatFactorDisplayValue(factor, isTrisomy);

                    return (
                      <div key={`${factor.name}-${idx}`} className="py-2">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() =>
                            setExpandedIndex(isExpanded ? null : idx)
                          }
                          className="flex min-h-[56px] w-full flex-wrap items-center justify-between gap-4 rounded-xl px-3 py-3 text-right transition-colors hover:bg-white/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                dir="auto"
                                className="text-sm font-bold text-slate-900"
                              >
                                {factor.name}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold ${fStyle.bgClass} ${fStyle.textClass}`}
                              >
                                <span>{fStyle.symbol}</span>
                                <span>{factor.status}</span>
                              </span>
                              {sigBadge && factor.status !== 'نرمال' && (
                                <span
                                  className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ${sigBadge.className}`}
                                >
                                  {sigBadge.label}
                                </span>
                              )}
                            </div>

                            <div className="mt-1 text-xs text-slate-600">
                              <span>محدوده مرجع: </span>
                              <span
                                dir="auto"
                                className="inline-block font-mono text-slate-700 tabular-nums"
                              >
                                {factor.reference_range || '—'}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-4 shrink-0">
                            <div
                              dir={displayVal.isPersian ? 'rtl' : 'ltr'}
                              className={displayVal.isPersian ? 'text-right' : 'text-left'}
                            >
                              <span
                                className={
                                  displayVal.isPersian
                                    ? 'text-sm font-bold text-slate-900'
                                    : 'font-mono text-base font-bold text-slate-900 tabular-nums'
                                }
                              >
                                {displayVal.text}
                              </span>
                              {factor.unit && (
                                <span className="ml-1.5 font-mono text-xs text-slate-500">
                                  {factor.unit}
                                </span>
                              )}
                            </div>

                            <span className="no-print text-slate-400">
                              {isExpanded ? (
                                <ChevronUp className="h-5 w-5" />
                              ) : (
                                <ChevronDown className="h-5 w-5" />
                              )}
                            </span>
                          </div>
                        </button>

                        {isExpanded && (
                          <div className="lab-glass-well mx-3 mb-2 rounded-xl px-4 py-3 text-sm leading-relaxed text-slate-700">
                            <p>{factor.explanation_fa}</p>

                            {rangeIndicator && (
                              <div className="mt-3 border-t border-slate-900/10 pt-2.5">
                                <div
                                  dir="ltr"
                                  className="relative h-2 w-full overflow-hidden rounded-full bg-slate-200/80"
                                >
                                  <div
                                    className="absolute inset-y-0 bg-emerald-500/25"
                                    style={{ left: '16.67%', right: '16.67%' }}
                                  />
                                  <span
                                    className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow ${
                                      rangeIndicator.outOfRange
                                        ? 'bg-amber-600'
                                        : 'bg-teal-700'
                                    }`}
                                    style={{
                                      left: `${rangeIndicator.percent}%`,
                                    }}
                                  />
                                </div>
                                <div
                                  dir="ltr"
                                  className="mt-1 flex justify-between font-mono text-[10px] text-slate-500 tabular-nums"
                                >
                                  <span>min: {factor.reference_min}</span>
                                  <span>max: {factor.reference_max}</span>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </GlassCard>

            {/* Raw OCR Inspection Accordion */}
            {job.ocr_text && (
              <GlassCard className="no-print overflow-hidden rounded-2xl">
                <button
                  type="button"
                  onClick={() => setShowOcrText((prev) => !prev)}
                  className="flex min-h-[52px] w-full items-center justify-between rounded-2xl px-6 py-4 text-sm font-semibold text-slate-700 transition-colors hover:bg-white/45"
                >
                  <span className="flex items-center gap-2">
                    <FileText
                      className="h-4 w-4 text-slate-500"
                      aria-hidden="true"
                    />
                    <span>مشاهده متن خام استخراج‌شده (OCR)</span>
                  </span>
                  {showOcrText ? (
                    <ChevronUp className="h-4 w-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-400" />
                  )}
                </button>

                {showOcrText && (
                  <pre
                    dir="auto"
                    className="max-h-96 overflow-auto border-t border-white/65 bg-white/45 p-6 font-mono text-xs leading-relaxed text-slate-700 whitespace-pre-wrap"
                  >
                    {job.ocr_text}
                  </pre>
                )}
              </GlassCard>
            )}

            <p className="text-center text-xs font-medium text-slate-700">
              توضیحات ارائه‌شده جنبه آگاهی‌بخشی برای بیمار دارد و جایگزین معاینه و تشخیص قطعی پزشک معالج نیست.
            </p>
          </div>
        </div>
      ) : (
        <GlassCard className="mt-6 rounded-2xl p-8 text-center">
          <p className="text-sm text-slate-600">
            نتیجه تحلیل هنوز آماده نیست یا با خطا مواجه شده است.
          </p>
        </GlassCard>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/25 p-4 backdrop-blur-md"
        >
          <GlassCard className="w-full max-w-md rounded-2xl p-6">
            <h2
              id="delete-modal-title"
              className="text-lg font-bold text-slate-900"
            >
              حذف پرونده آزمایش؟
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              آیا از حذف «{job.title}» و تمام تصاویر مرتبط با آن مطمئن هستید؟ این عملیات قابل بازگشت نیست.
            </p>
            <div className="mt-6 flex items-center justify-end gap-3">
              <Button
                variant="glass"
                disabled={deleting}
                onClick={() => setConfirmDeleteOpen(false)}
              >
                انصراف
              </Button>
              <Button
                variant="filled"
                destructive
                disabled={deleting}
                onClick={handleConfirmDelete}
              >
                {deleting ? 'در حال حذف...' : 'بله، حذف شود'}
              </Button>
            </div>
          </GlassCard>
        </div>
      )}
    </section>
  );
}
