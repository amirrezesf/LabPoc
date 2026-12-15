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
import type {
  AnalysisJob,
  FactorStatus,
  HealthLabel,
  TrisomyRiskCategory,
  TrisomyRiskSource,
  TrisomyScreeningMethod,
} from '../types/lab';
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

function formatScreeningMethodLabel(method?: TrisomyScreeningMethod): string | null {
  if (method === 'cfdna') return 'غربالگری NIPT / cfDNA';
  if (method === 'combined_first_trimester') {
    return 'غربالگری ترکیبی سه‌ماهه اول (Combined / FMF)';
  }
  if (method === 'quad_marker') return 'کواد مارکر سه‌ماهه دوم (Quad Marker)';
  if (method === 'other') return 'غربالگری بارداری و تریزومی';
  return null;
}

function formatRiskSourceLabel(source?: TrisomyRiskSource): string | null {
  if (source === 'lab_label') return 'برچسب آزمایشگاه';
  if (source === 'numeric_cutoff') return 'آستانه عددی';
  if (source === 'not_reported') return 'ثبت‌نشده';
  return null;
}

function formatFactorDisplayValue(
  factor: { name: string; value: string; status: string },
  isTrisomy: boolean
): { text: string; isPersian: boolean } {
  const raw = String(factor.value ?? '').trim();
  const hasVerdict =
    raw.includes('منفی') ||
    raw.includes('مثبت') ||
    raw.includes('خطر متوسط') ||
    raw.includes('بینابینی') ||
    raw.includes('نامشخص');

  if (!isTrisomy || hasVerdict) {
    return { text: raw, isPersian: /[\u0600-\u06FF]/.test(raw) };
  }

  const lowerName = factor.name.toLowerCase();
  const isQuantitativeMeasure =
    /fetal\s*fraction|cfdna\s*%|کسر\s*جنینی|fetal\s*sex|جنسیت|papp-?a|hcg|afp|ue3|inhibin|mom|crl|nuchal|nt\b|سن\s*بارداری/.test(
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

function normalizeDisplayFactorStatus(raw: unknown): FactorStatus {
  const clean = String(raw ?? '').trim();
  if (clean === 'نرمال' || clean === 'بالا' || clean === 'پایین' || clean === 'ناشناخت') {
    return clean;
  }
  const lower = clean.toLowerCase();
  if (lower === 'normal') return 'نرمال';
  if (lower === 'high') return 'بالا';
  if (lower === 'low') return 'پایین';
  return 'ناشناخت';
}

function normalizeDisplayHealthLabel(raw: unknown): HealthLabel {
  const clean = String(raw ?? '').trim();
  if (
    clean === 'عالی' ||
    clean === 'خوب' ||
    clean === 'متوسط' ||
    clean === 'ضعیف' ||
    clean === 'بحرانی'
  ) {
    return clean;
  }
  const lower = clean.toLowerCase();
  if (lower === 'excellent') return 'عالی';
  if (lower === 'good') return 'خوب';
  if (lower === 'moderate' || lower === 'fair') return 'متوسط';
  if (lower === 'poor') return 'ضعیف';
  if (lower === 'critical') return 'بحرانی';
  return 'متوسط';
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
    screeningMethod: ai?.trisomy_details?.screening_method,
  });

  const trisomyMainResults = useMemo(
    () =>
      Array.isArray(ai?.trisomy_details?.main_results)
        ? ai.trisomy_details.main_results
        : [],
    [ai]
  );
  const trisomyAdditionalResults = useMemo(
    () =>
      Array.isArray(ai?.trisomy_details?.additional_results)
        ? ai.trisomy_details.additional_results
        : [],
    [ai]
  );
  const trisomyNotes = useMemo(
    () =>
      Array.isArray(ai?.trisomy_details?.notes)
        ? ai.trisomy_details.notes.filter((n): n is string => Boolean(n))
        : [],
    [ai]
  );

  const visibleUnreadableFields = useMemo(() => {
    const td = ai?.trisomy_details;
    if (!td) return [];
    const resolvedConditions = new Set<string>();
    for (const r of trisomyMainResults) {
      if (resolveTrisomyRowRisk(r) !== 'unclear') resolvedConditions.add(r.condition);
    }
    for (const r of trisomyAdditionalResults) {
      if (resolveTrisomyRowRisk(r) !== 'unclear') resolvedConditions.add(r.condition);
    }
    return filterApplicableUnreadableFields(
      Array.isArray(td.unreadable_fields) ? td.unreadable_fields : [],
      {
        testType: ai?.test_type,
        trisomyType: job.trisomy_type,
        fetalFractionPercent: td.fetal_fraction_percent,
        screeningMethod: td.screening_method,
        resolvedConditions,
      }
    );
  }, [ai, job.trisomy_type, trisomyMainResults, trisomyAdditionalResults]);

  const rawRating = ai?.health_rating as
    | { score?: number; label?: HealthLabel | string; reasoning?: string; reasoning_fa?: string }
    | null
    | undefined;
  const rating = rawRating
    ? {
        score: typeof rawRating.score === 'number' ? rawRating.score : 5,
        label: normalizeDisplayHealthLabel(rawRating.label),
        reasoning: rawRating.reasoning || rawRating.reasoning_fa || '',
      }
    : null;
  const healthStyle = getHealthStyle(rating?.label);

  const testCategories = useMemo(
    () =>
      Array.isArray(ai?.test_categories)
        ? ai.test_categories.filter((c): c is string => Boolean(c))
        : [],
    [ai]
  );

  const possibleReasons = useMemo(
    () =>
      Array.isArray(ai?.possible_reasons)
        ? ai.possible_reasons.filter((r): r is string => Boolean(r))
        : [],
    [ai]
  );

  const factors = useMemo(() => {
    const aiAny = ai as unknown as Record<string, unknown> | null | undefined;
    let rawList: unknown[] = Array.isArray(ai?.factors) ? ai.factors : [];

    const prenatalSchemaKeys = new Set([
      'maternal',
      'ultrasound',
      'biochemistry',
      'cfdna',
      'risk_basis_note',
      'calculation_software',
      'operator',
    ]);

    if (rawList.length === 0 && aiAny && typeof aiAny === 'object') {
      const containers: Record<string, unknown>[] = [aiAny];
      for (const wk of ['result', 'data', 'analysis', 'report', 'output']) {
        const nested = aiAny[wk];
        if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
          containers.push(nested as Record<string, unknown>);
        }
      }
      const candidateKeys = [
        'lab_factors',
        'test_factors',
        'parameters',
        'biomarkers',
        'results',
        'lab_results',
        'test_results',
        'tests',
        'items',
        'analytes',
        'findings',
        'blood_tests',
        'values',
        'metrics',
      ];
      for (const container of containers) {
        const splitCombined: unknown[] = [];
        for (const sk of ['abnormal_factors', 'normal_factors', 'abnormal_results', 'normal_results']) {
          const part = container[sk];
          if (Array.isArray(part)) splitCombined.push(...part);
        }
        if (splitCombined.length > 0) {
          rawList = splitCombined;
          break;
        }
        for (const gk of ['panels', 'categories', 'sections', 'groups', 'panel_results']) {
          const groups = container[gk];
          if (Array.isArray(groups)) {
            const grouped: unknown[] = [];
            for (const grp of groups) {
              if (!grp || typeof grp !== 'object') continue;
              const gObj = grp as Record<string, unknown>;
              for (const ck of ['factors', ...candidateKeys]) {
                if (Array.isArray(gObj[ck])) {
                  grouped.push(...(gObj[ck] as unknown[]));
                  break;
                }
              }
            }
            if (grouped.length > 0) {
              rawList = grouped;
              break;
            }
          }
        }
        if (rawList.length > 0) break;

        for (const k of candidateKeys) {
          const val = container[k];
          if (Array.isArray(val) && val.length > 0) {
            rawList = val;
            break;
          }
          if (val && typeof val === 'object' && !Array.isArray(val)) {
            const valObj = val as Record<string, unknown>;
            if (
              'maternal' in valObj ||
              'ultrasound' in valObj ||
              'biochemistry' in valObj ||
              'cfdna' in valObj
            ) {
              continue;
            }
            const entries = Object.entries(valObj);
            if (entries.length > 0) {
              rawList = entries.map(([nameKey, entryVal]) =>
                entryVal && typeof entryVal === 'object'
                  ? { name: nameKey, ...(entryVal as Record<string, unknown>) }
                  : { name: nameKey, value: String(entryVal ?? '') }
              );
              break;
            }
          }
        }
        if (rawList.length > 0) break;
      }
    }

    if (rawList.length > 0) {
      const mapped = rawList
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .map((f) => {
          const valStr = String(f.value ?? f.result ?? f.measured_value ?? '');
          const rawUnit = f.unit ? String(f.unit) : f.units ? String(f.units) : '';
          const cleanUnit =
            rawUnit && valStr.toLowerCase().includes(rawUnit.toLowerCase())
              ? ''
              : rawUnit;
          const rawRef = String(
            f.reference_range ?? f.normal_range ?? f.ref_range ?? f.range ?? ''
          ).replace(/MoM:\s*([0-9۰-۹.,]+\s*MoM)/gi, '$1');
          return {
            name: String(f.name ?? f.test_name ?? f.factor ?? f.parameter ?? ''),
            value: valStr,
            unit: cleanUnit,
            reference_range: rawRef,
            reference_min: typeof f.reference_min === 'number' ? f.reference_min : undefined,
            reference_max: typeof f.reference_max === 'number' ? f.reference_max : undefined,
            status: normalizeDisplayFactorStatus(f.status ?? f.flag ?? f.interpretation),
            clinical_significance: f.clinical_significance
              ? String(f.clinical_significance)
              : undefined,
            explanation_fa: String(
              f.explanation_fa ?? f.explanation ?? f.description_fa ?? ''
            ),
          };
        })
        .filter((f) => {
          if (!f.name && !f.value) return false;
          if (isTrisomy && prenatalSchemaKeys.has(f.name.trim().toLowerCase())) {
            return false;
          }
          return true;
        });

      if (mapped.length > 0) {
        return mapped;
      }
    }

    if (isTrisomy && ai?.trisomy_details) {
      const td = ai.trisomy_details;
      const rebuilt: Array<{
        name: string;
        value: string;
        unit: string;
        reference_range: string;
        reference_min: number | undefined;
        reference_max: number | undefined;
        status: FactorStatus;
        clinical_significance: string | undefined;
        explanation_fa: string;
      }> = [];

      if (typeof td.fetal_fraction_percent === 'number') {
        const lowFf = td.fetal_fraction_percent < 4;
        rebuilt.push({
          name: 'Fetal Fraction (cfDNA)',
          value: String(td.fetal_fraction_percent),
          unit: '%',
          reference_range: '>= 4.0 %',
          reference_min: 4.0,
          reference_max: 100,
          status: lowFf ? 'پایین' : 'نرمال',
          clinical_significance: lowFf ? 'mild' : 'normal',
          explanation_fa: lowFf
            ? 'درصد DNA آزاد جنینی کمتر از ۴ درصد گزارش شده است.'
            : 'درصد DNA آزاد جنینی گزارش‌شده در برگه آزمایش.',
        });
      }

      for (const r of [...trisomyMainResults, ...trisomyAdditionalResults]) {
        const risk = resolveTrisomyRowRisk(r);
        const verdict =
          risk === 'high_risk'
            ? 'مثبت (پرخطر)'
            : risk === 'intermediate'
              ? 'خطر متوسط (بینابینی)'
              : risk === 'low_risk'
                ? 'منفی (کم‌خطر)'
                : 'نامشخص';
        const status: FactorStatus =
          risk === 'high_risk'
            ? 'بالا'
            : risk === 'intermediate' || risk === 'unclear'
              ? 'ناشناخت'
              : 'نرمال';
        const mainItem = r as { adjusted_risk_raw?: string | null; background_risk_raw?: string | null; numeric_risk?: string | null };
        const refParts = [
          mainItem.adjusted_risk_raw || mainItem.numeric_risk
            ? `ریسک تعدیل‌شده: ${mainItem.adjusted_risk_raw || mainItem.numeric_risk}`
            : '',
          mainItem.background_risk_raw ? `ریسک پایه: ${mainItem.background_risk_raw}` : '',
          r.risk_category_raw ? `گزارش برگه: ${r.risk_category_raw}` : '',
        ].filter(Boolean);
        rebuilt.push({
          name: String(r.condition || ''),
          value: verdict,
          unit: '',
          reference_range: refParts.join(' · ') || '—',
          reference_min: undefined,
          reference_max: undefined,
          status,
          clinical_significance: risk === 'high_risk' ? 'major' : 'normal',
          explanation_fa: String(r.explanation_fa || ''),
        });
      }

      if (typeof td.factors?.ultrasound?.nt_mm === 'number') {
        rebuilt.push({
          name: 'Nuchal Translucency (NT)',
          value: String(td.factors.ultrasound.nt_mm),
          unit: 'mm',
          reference_range: 'مقدار ثبت‌شده در سونوگرافی',
          reference_min: undefined,
          reference_max: undefined,
          status: 'نرمال',
          clinical_significance: 'normal',
          explanation_fa: `اندازه شفافیت پشت گردن جنین (NT) برابر با ${td.factors.ultrasound.nt_mm} میلی‌متر ثبت شده است.`,
        });
      }
      if (typeof td.factors?.ultrasound?.crl_mm === 'number') {
        rebuilt.push({
          name: 'Crown-Rump Length (CRL)',
          value: String(td.factors.ultrasound.crl_mm),
          unit: 'mm',
          reference_range: 'مقدار ثبت‌شده در سونوگرافی',
          reference_min: undefined,
          reference_max: undefined,
          status: 'نرمال',
          clinical_significance: 'normal',
          explanation_fa: `طول فرق سر تا نشیمنگاه جنین (CRL) برابر با ${td.factors.ultrasound.crl_mm} میلی‌متر ثبت شده است.`,
        });
      }

      for (const bio of td.factors?.biochemistry || []) {
        if (!bio.marker) continue;
        const valStr = bio.value_raw || (bio.value !== null ? String(bio.value) : '');
        const momStr = bio.mom_raw
          ? `MoM: ${bio.mom_raw}`
          : bio.mom !== null
            ? `MoM: ${bio.mom}`
            : '';
        rebuilt.push({
          name: bio.marker,
          value: valStr || bio.mom_raw || String(bio.mom ?? ''),
          unit: valStr ? bio.unit || '' : 'MoM',
          reference_range:
            [momStr, bio.reference_range_raw || ''].filter(Boolean).join(' · ') ||
            'مقدار بیوشیمیایی گزارش‌شده',
          reference_min: undefined,
          reference_max: undefined,
          status: 'نرمال',
          clinical_significance: 'normal',
          explanation_fa: `مقدار ${bio.marker} مطابق برگه آزمایش ثبت شده است.`,
        });
      }

      return rebuilt;
    }

    return [];
  }, [ai, isTrisomy, trisomyMainResults, trisomyAdditionalResults]);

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

  const tagEntries = useMemo<[string, HealthLabel][]>(() => {
    const rawTags = ai?.tags as unknown;
    if (Array.isArray(rawTags)) {
      return rawTags
        .filter((item): item is { category?: string; label?: string } => Boolean(item && typeof item === 'object'))
        .filter((item) => Boolean(item.category))
        .map((item) => [String(item.category), normalizeDisplayHealthLabel(item.label)]);
    }
    if (rawTags && typeof rawTags === 'object') {
      return Object.entries(rawTags as Record<string, unknown>)
        .filter(([k]) => Boolean(k))
        .map(([k, v]) => [k, normalizeDisplayHealthLabel(v)]);
    }
    return [];
  }, [ai]);

  const pagesCount = Array.isArray(job.pages) ? job.pages.length : 0;

  const actionMenuItems: MenuEntry[] = useMemo(
    () => [
      ...(onEditOcr && (job.ocr_text?.trim() || pagesCount > 0)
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
    [job, pagesCount, onEditOcr, onRetry]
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
                  {job.owner_name ? ` · ${job.owner_name}` : ''}
                </p>
                {testCategories.length > 0 && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    بخش‌ها: {testCategories.join(' · ')}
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
                      {formatScreeningMethodLabel(ai.trisomy_details.screening_method) && (
                        <div className="flex items-center justify-between gap-2">
                          <span>روش غربالگری</span>
                          <span className="font-semibold text-slate-900 text-left">
                            {formatScreeningMethodLabel(ai.trisomy_details.screening_method)}
                          </span>
                        </div>
                      )}
                      {ai.trisomy_details.overall_screening_classification?.raw && (
                        <div className="flex items-center justify-between gap-2">
                          <span>برچسب کلی برگه</span>
                          <span dir="ltr" className="font-semibold text-slate-900">
                            {ai.trisomy_details.overall_screening_classification.raw}
                          </span>
                        </div>
                      )}
                      {typeof ai.trisomy_details.fetal_fraction_percent === 'number' && (
                        <div className="flex items-center justify-between">
                          <span>کسر جنینی (Fetal Fraction)</span>
                          <span className="font-semibold text-slate-900 tabular-nums">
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
                        <span className="font-semibold text-slate-800 tabular-nums">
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
                {trisomyVerdict &&
                trisomyVerdict.status !== 'unclear' &&
                (!ai.summary_fa || ai.summary_fa.includes('مشخص یا کامل نیست'))
                  ? trisomyVerdict.status === 'positive'
                    ? 'بر اساس اطلاعات گزارش، نتیجه‌ی غربالگری پرخطر ارزیابی شده است. لطفاً با پزشک خود مشورت کنید.'
                    : trisomyVerdict.status === 'intermediate'
                      ? 'بر اساس اطلاعات گزارش، نتیجه‌ی غربالگری در گروه خطر متوسط قرار دارد. برای بررسی و تصمیم‌گیری درباره پیگیری‌های لازم با پزشک خود مشورت کنید.'
                      : 'بر اساس اطلاعات گزارش، نتیجه‌ی غربالگری کم‌خطر ارزیابی شده است. این نتیجه جایگزین نظر پزشک نیست.'
                  : ai.summary_fa}
              </p>

              {possibleReasons.length > 0 && (
                <div className="mt-5 border-t border-slate-900/10 pt-4">
                  <h3 className="text-xs font-semibold text-slate-500">
                    دلایل رایج تجویز این آزمایش
                  </h3>
                  <ul className="mt-2.5 space-y-1.5 text-sm text-slate-700">
                    {possibleReasons.map((reason, idx) => (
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
                      {formatScreeningMethodLabel(ai.trisomy_details.screening_method) ||
                        (isNonCfdna
                          ? `داده‌های ساختاریافته ${job.trisomy_type || 'غربالگری تریزومی'}`
                          : 'داده‌های ساختاریافته غربالگری تریزومی (cfDNA / NIPT)')}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 text-xs">
                    {ai.trisomy_details.overall_screening_classification?.raw && (
                      <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-800">
                        طبقه‌بندی کلی برگه:{' '}
                        <span dir="ltr">
                          {ai.trisomy_details.overall_screening_classification.raw}
                        </span>
                      </span>
                    )}
                    {typeof ai.trisomy_details.fetal_fraction_percent === 'number' && (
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

                {trisomyMainResults.length > 0 && (
                  <div className="mt-4 space-y-2">
                    <h3 className="text-xs font-semibold text-slate-500">
                      نتایج اصلی کروموزومی
                    </h3>
                    <div className="divide-y divide-slate-900/10 rounded-xl border border-white/75 bg-white/45">
                      {trisomyMainResults.map((item, idx) => {
                        const badge = getTrisomyRiskBadge(resolveTrisomyRowRisk(item));
                        const sourceLabel = formatRiskSourceLabel(item.risk_category_source);
                        const adjRisk = item.adjusted_risk_raw || item.numeric_risk;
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
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                                {item.risk_category_raw && (
                                  <span>
                                    گزارش آزمایشگاه:{' '}
                                    <span dir="ltr" className="font-medium text-slate-700">
                                      {item.risk_category_raw}
                                    </span>
                                  </span>
                                )}
                                {item.background_risk_raw && (
                                  <span>
                                    ریسک پایه:{' '}
                                    <span dir="ltr" className="tabular-nums">
                                      {item.background_risk_raw}
                                    </span>
                                  </span>
                                )}
                                {sourceLabel && (
                                  <span className="text-slate-400">
                                    منبع: {sourceLabel}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2.5 shrink-0">
                              {adjRisk && (
                                <span
                                  dir="ltr"
                                  title="ریسک تعدیل‌شده (Adjusted Risk)"
                                  className="font-semibold text-slate-700 tabular-nums"
                                >
                                  {adjRisk}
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

                {trisomyAdditionalResults.length > 0 && (
                  <div className="mt-4 space-y-2">
                    <h3 className="text-xs font-semibold text-slate-500">
                      سایر کروموزوم‌ها و بررسی‌های تکمیلی
                    </h3>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {trisomyAdditionalResults.map((item, idx) => {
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

                {/* Extracted Ultrasound, Biochemistry & Maternal Factors */}
                {ai.trisomy_details.factors && (
                  <div className="mt-4 space-y-4">
                    {ai.trisomy_details.factors.ultrasound &&
                      (ai.trisomy_details.factors.ultrasound.gestational_age_raw ||
                        ai.trisomy_details.factors.ultrasound.nt_mm !== null ||
                        ai.trisomy_details.factors.ultrasound.crl_mm !== null ||
                        ai.trisomy_details.factors.ultrasound.fetal_heart_rate_bpm !== null ||
                        (ai.trisomy_details.factors.ultrasound.other?.length ?? 0) > 0) && (
                        <div className="space-y-2">
                          <h3 className="text-xs font-semibold text-slate-500">
                            یافته‌های سونوگرافی درج‌شده در برگه
                          </h3>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
                            {ai.trisomy_details.factors.ultrasound.gestational_age_raw && (
                              <div className="lab-glass-well rounded-xl px-3 py-2">
                                <div className="text-[11px] text-slate-500">سن بارداری</div>
                                <div dir="auto" className="mt-0.5 font-bold text-slate-800 tabular-nums">
                                  {ai.trisomy_details.factors.ultrasound.gestational_age_raw}
                                </div>
                              </div>
                            )}
                            {typeof ai.trisomy_details.factors.ultrasound.nt_mm === 'number' && (
                              <div className="lab-glass-well rounded-xl px-3 py-2">
                                <div className="text-[11px] text-slate-500">NT</div>
                                <div dir="ltr" className="mt-0.5 font-bold text-slate-800 tabular-nums">
                                  {ai.trisomy_details.factors.ultrasound.nt_mm} mm
                                </div>
                              </div>
                            )}
                            {typeof ai.trisomy_details.factors.ultrasound.crl_mm === 'number' && (
                              <div className="lab-glass-well rounded-xl px-3 py-2">
                                <div className="text-[11px] text-slate-500">CRL</div>
                                <div dir="ltr" className="mt-0.5 font-bold text-slate-800 tabular-nums">
                                  {ai.trisomy_details.factors.ultrasound.crl_mm} mm
                                </div>
                              </div>
                            )}
                            {typeof ai.trisomy_details.factors.ultrasound.fetal_heart_rate_bpm ===
                              'number' && (
                              <div className="lab-glass-well rounded-xl px-3 py-2">
                                <div className="text-[11px] text-slate-500">ضربان قلب جنین</div>
                                <div dir="ltr" className="mt-0.5 font-bold text-slate-800 tabular-nums">
                                  {ai.trisomy_details.factors.ultrasound.fetal_heart_rate_bpm} bpm
                                </div>
                              </div>
                            )}
                          </div>
                          {(ai.trisomy_details.factors.ultrasound.other?.length ?? 0) > 0 && (
                            <p className="text-[11px] text-slate-600">
                              سایر موارد سونوگرافی:{' '}
                              <span dir="auto" className="font-medium text-slate-800">
                                {ai.trisomy_details.factors.ultrasound.other!.join(' · ')}
                              </span>
                            </p>
                          )}
                        </div>
                      )}

                    {Array.isArray(ai.trisomy_details.factors.biochemistry) &&
                      ai.trisomy_details.factors.biochemistry.length > 0 && (
                        <div className="space-y-2">
                          <h3 className="text-xs font-semibold text-slate-500">
                            مارکرهای بیوشیمیایی گزارش‌شده
                          </h3>
                          <div className="divide-y divide-slate-900/10 rounded-xl border border-white/75 bg-white/45">
                            {ai.trisomy_details.factors.biochemistry.map((bio, bIdx) => {
                              const rawValStr = String(bio.value_raw ?? bio.value ?? '').trim();
                              const unitStr = bio.unit ? String(bio.unit).trim() : '';
                              const showUnit =
                                Boolean(unitStr) &&
                                !rawValStr.toLowerCase().includes(unitStr.toLowerCase());
                              const rawMomStr = String(bio.mom_raw ?? bio.mom ?? '').trim();
                              const showMomSuffix =
                                Boolean(rawMomStr) && !rawMomStr.toLowerCase().includes('mom');
                              return (
                                <div
                                  key={`${bio.marker}-${bIdx}`}
                                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                                >
                                  <div>
                                    <span dir="ltr" className="font-bold text-slate-900">
                                      {bio.marker}
                                    </span>
                                    {bio.reference_range_raw && (
                                      <span className="mr-2 text-[11px] text-slate-500">
                                        مرجع: <span dir="ltr">{bio.reference_range_raw}</span>
                                      </span>
                                    )}
                                  </div>
                                  <div dir="ltr" className="flex items-center gap-3 tabular-nums">
                                    {rawValStr && (
                                      <span className="font-semibold text-slate-800">
                                        {rawValStr}
                                        {showUnit ? ` ${unitStr}` : ''}
                                      </span>
                                    )}
                                    {rawMomStr && (
                                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                        {rawMomStr}
                                        {showMomSuffix ? ' MoM' : ''}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                    {(typeof ai.trisomy_details.factors.maternal?.age_years === 'number' ||
                      typeof ai.trisomy_details.factors.maternal?.weight_kg === 'number' ||
                      ai.trisomy_details.factors.calculation_software ||
                      ai.trisomy_details.factors.risk_basis_note) && (
                      <div className="lab-glass-well space-y-1.5 rounded-xl px-4 py-3 text-xs text-slate-600">
                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                          {typeof ai.trisomy_details.factors.maternal?.age_years === 'number' && (
                            <span>
                              سن مادر:{' '}
                              <strong className="text-slate-800 tabular-nums">
                                {toPersianDigits(ai.trisomy_details.factors.maternal.age_years)} سال
                              </strong>
                            </span>
                          )}
                          {typeof ai.trisomy_details.factors.maternal?.weight_kg === 'number' && (
                            <span>
                              وزن:{' '}
                              <strong className="text-slate-800 tabular-nums">
                                {toPersianDigits(ai.trisomy_details.factors.maternal.weight_kg)} کیلوگرم
                              </strong>
                            </span>
                          )}
                          {ai.trisomy_details.factors.calculation_software && (
                            <span>
                              نرم‌افزار محاسبه:{' '}
                              <strong dir="ltr" className="text-slate-800">
                                {ai.trisomy_details.factors.calculation_software}
                              </strong>
                            </span>
                          )}
                        </div>
                        {ai.trisomy_details.factors.risk_basis_note && (
                          <p dir="auto" className="text-[11px] leading-relaxed text-slate-500">
                            {ai.trisomy_details.factors.risk_basis_note}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {(visibleUnreadableFields.length > 0 ||
                  trisomyNotes.length > 0) && (
                  <div className="mt-4 space-y-2 border-t border-slate-900/10 pt-3 text-xs">
                    {visibleUnreadableFields.length > 0 && (
                      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-amber-900">
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                          aria-hidden="true"
                        />
                        <span>
                          فیلدهای ناخوانا یا ناقص در تصویر:{' '}
                          <span dir="ltr" className="font-semibold">
                            {visibleUnreadableFields.join(', ')}
                          </span>
                        </span>
                      </div>
                    )}
                    {trisomyNotes.length > 0 && (
                      <div className="lab-glass-well rounded-xl px-3.5 py-2.5 text-slate-700">
                        <span className="font-bold text-slate-900">یادداشت‌های برگه: </span>
                        <span>{trisomyNotes.join(' · ')}</span>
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
                  <div className="py-8 text-center">
                    <p className="text-sm text-slate-600">
                      {factors.length === 0
                        ? 'هیچ فاکتور قابل خواندنی از متن OCR این آزمایش استخراج نشده است.'
                        : 'موردی در این دسته‌بندی وجود ندارد.'}
                    </p>
                    {factors.length === 0 && (
                      <>
                        <p className="mt-1.5 text-xs text-slate-500">
                          {job.ocr_text?.trim()
                            ? `متن استخراج‌شده OCR شامل ${toPersianDigits(job.ocr_text.trim().length)} کاراکتر است؛ کیفیت متن OCR را در بخش پایین یا جزئیات مدل را در صفحه لاگ‌ها بررسی کنید.`
                            : 'متن OCR برای این آزمایش خالی است؛ لطفاً کیفیت تصویر یا تنظیمات موتور OCR را بررسی کنید.'}
                        </p>
                        <div className="no-print mt-4 flex flex-wrap items-center justify-center gap-2.5">
                          {onEditOcr && (
                            <Button
                              variant="glass"
                              icon={<FileEdit className="h-3.5 w-3.5" />}
                              onClick={() => onEditOcr(job)}
                            >
                              مشاهده/ویرایش متن OCR و تحلیل مجدد
                            </Button>
                          )}
                          <Button
                            variant="glass"
                            icon={<RotateCcw className="h-3.5 w-3.5" />}
                            onClick={() => onRetry(job.id)}
                          >
                            استخراج مجدد OCR و تحلیل
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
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
                                className="inline-block text-slate-700 tabular-nums"
                              >
                                {factor.reference_range || '—'}
                              </span>
                            </div>
                          </div>

                          <div className="flex min-w-0 max-w-full items-center gap-4">
                            <div
                              dir={displayVal.isPersian ? 'rtl' : 'ltr'}
                              className={`min-w-0 break-words ${
                                displayVal.isPersian ? 'text-right' : 'text-left'
                              }`}
                            >
                              <span
                                className={
                                  displayVal.isPersian
                                    ? 'text-sm font-bold text-slate-900'
                                    : 'text-base font-bold text-slate-900 tabular-nums'
                                }
                              >
                                {displayVal.text}
                              </span>
                              {factor.unit && (
                                <span className="ml-1.5 text-xs text-slate-500">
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
                                  className="mt-1 flex justify-between text-[10px] text-slate-500 tabular-nums"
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
                    className="max-h-96 overflow-auto border-t border-white/65 bg-white/45 p-6 text-xs leading-relaxed text-slate-700 whitespace-pre-wrap"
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
