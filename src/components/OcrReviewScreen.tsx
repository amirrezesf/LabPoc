import { useEffect, useMemo, useState } from 'react';
import { Button, SegmentedControl } from 'glisse';
import { GlassCard } from './GlassCard';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileCheck2,
  Loader2,
  RotateCcw,
  Save,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AnalysisJob } from '../types/lab';
import { toPersianDigits } from '../utils/formatters';

interface OcrReviewScreenProps {
  job: AnalysisJob;
  onConfirmed: (updatedJob: AnalysisJob) => void;
  onReextractOcr: (jobId: string) => void;
  onBackToDashboard: () => void;
}

type ReviewMode = 'per_page' | 'combined';

function parsePagesFromCombinedText(
  combined: string,
  pageNumbers: number[]
): Record<number, string> {
  const result: Record<number, string> = {};
  for (const num of pageNumbers) {
    result[num] = '';
  }
  if (!combined.trim()) return result;

  const markerRegex = /---\s*صفحه\s*(\d+)\s*---/g;
  const matches = Array.from(combined.matchAll(markerRegex));
  if (matches.length === 0) {
    if (pageNumbers.length > 0) {
      result[pageNumbers[0]] = combined.trim();
    }
    return result;
  }

  for (let i = 0; i < matches.length; i++) {
    const pageNum = Number(matches[i][1]);
    const startIdx = (matches[i].index ?? 0) + matches[i][0].length;
    const endIdx =
      i + 1 < matches.length ? (matches[i + 1].index ?? combined.length) : combined.length;
    result[pageNum] = combined.slice(startIdx, endIdx).trim();
  }
  return result;
}

function buildCombinedFromPages(
  pageNumbers: number[],
  pageTexts: Record<number, string>
): string {
  return pageNumbers
    .filter((num) => (pageTexts[num] || '').trim().length > 0)
    .map((num) => `--- صفحه ${num} ---\n${pageTexts[num].trim()}`)
    .join('\n\n');
}

export function OcrReviewScreen({
  job,
  onConfirmed,
  onReextractOcr,
  onBackToDashboard,
}: OcrReviewScreenProps) {
  const hasPages = job.pages.length > 0;
  const pageNumbers = useMemo(
    () => job.pages.map((p) => p.pageNumber),
    [job.pages]
  );

  const [mode, setMode] = useState<ReviewMode>(hasPages ? 'per_page' : 'combined');
  const [activePageNum, setActivePageNum] = useState<number>(
    job.pages[0]?.pageNumber ?? 1
  );
  const [zoomed, setZoomed] = useState(false);

  const [pageTexts, setPageTexts] = useState<Record<number, string>>(() => {
    const initial: Record<number, string> = {};
    const parsedFallback = parsePagesFromCombinedText(
      job.ocr_text || '',
      pageNumbers
    );
    for (const page of job.pages) {
      initial[page.pageNumber] =
        page.ocrText?.trim() || parsedFallback[page.pageNumber] || '';
    }
    return initial;
  });

  const [combinedText, setCombinedText] = useState<string>(() => {
    if (job.ocr_text?.trim()) return job.ocr_text;
    return buildCombinedFromPages(pageNumbers, pageTexts);
  });

  const [submitting, setSubmitting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  // Sync if job refreshes from server
  useEffect(() => {
    const nextPages: Record<number, string> = {};
    const parsedFallback = parsePagesFromCombinedText(
      job.ocr_text || '',
      job.pages.map((p) => p.pageNumber)
    );
    for (const p of job.pages) {
      nextPages[p.pageNumber] =
        p.ocrText?.trim() || parsedFallback[p.pageNumber] || '';
    }
    setPageTexts(nextPages);
    setCombinedText(
      job.ocr_text?.trim() ||
        buildCombinedFromPages(
          job.pages.map((p) => p.pageNumber),
          nextPages
        )
    );
    if (job.pages.length > 0) {
      setActivePageNum((prev) =>
        job.pages.some((p) => p.pageNumber === prev) ? prev : job.pages[0].pageNumber
      );
    }
  }, [job.id, job.ocr_text, job.pages]);

  const activePage = useMemo(
    () =>
      job.pages.find((p) => p.pageNumber === activePageNum) ?? job.pages[0] ?? null,
    [job.pages, activePageNum]
  );

  const handlePageTextChange = (pageNum: number, value: string) => {
    setFeedback(null);
    setPageTexts((prev) => {
      const next = { ...prev, [pageNum]: value };
      setCombinedText(buildCombinedFromPages(pageNumbers, next));
      return next;
    });
  };

  const handleCombinedTextChange = (value: string) => {
    setFeedback(null);
    setCombinedText(value);
    if (hasPages) {
      setPageTexts(parsePagesFromCombinedText(value, pageNumbers));
    }
  };

  const handleModeChange = (nextMode: ReviewMode) => {
    if (nextMode === 'combined' && hasPages) {
      setCombinedText(buildCombinedFromPages(pageNumbers, pageTexts));
    }
    setMode(nextMode);
  };

  const effectiveCombinedText = useMemo(() => {
    if (mode === 'combined' || !hasPages) {
      return combinedText.trim();
    }
    return buildCombinedFromPages(pageNumbers, pageTexts).trim();
  }, [mode, hasPages, combinedText, pageNumbers, pageTexts]);

  const buildEditPayload = () => {
    if (mode === 'combined' || !hasPages) {
      return {
        pages: job.pages.map((p) => ({
          pageNumber: p.pageNumber,
          ocrText: pageTexts[p.pageNumber] ?? '',
        })),
        ocr_text: effectiveCombinedText,
      };
    }
    return {
      pages: job.pages.map((p) => ({
        pageNumber: p.pageNumber,
        ocrText: pageTexts[p.pageNumber] ?? '',
      })),
      ocr_text: effectiveCombinedText,
    };
  };

  const handleSaveDraft = async () => {
    setSavingDraft(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(job.id)}/ocr/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildEditPayload()),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'خطا در ذخیره پیش‌نویس متن');
      }
      setFeedback({
        kind: 'success',
        text: 'تغییرات متن OCR با موفقیت ذخیره شد.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'ذخیره تغییرات ناموفق بود.',
      });
    } finally {
      setSavingDraft(false);
    }
  };

  const handleConfirmAndAnalyze = async () => {
    if (!effectiveCombinedText) {
      setFeedback({
        kind: 'error',
        text: 'متن آزمایش خالی است. لطفاً پیش از ارسال به هوش مصنوعی، متن استخراج‌شده را بررسی یا وارد کنید.',
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/jobs/${encodeURIComponent(job.id)}/confirm-ocr/`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildEditPayload()),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'خطا در تایید متن و شروع تحلیل هوشمند');
      }
      onConfirmed(data.job as AnalysisJob);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'امکان شروع تحلیل هوشمند وجود نداشت.',
      });
      setSubmitting(false);
    }
  };

  const skippedCount = job.pages.filter((p) => p.status === 'skipped').length;
  const charCount = effectiveCombinedText.length;
  const lineCount = effectiveCombinedText
    ? effectiveCombinedText.split(/\r?\n/).filter((l) => l.trim()).length
    : 0;

  return (
    <section className="px-4 py-6 pb-16 sm:px-6 lg:px-7">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-white/60 pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
              بازبینی و تایید متن استخراج‌شده — {job.title}
            </h1>
            {job.ocr_engine_label && (
              <span className="rounded-lg border border-white/80 bg-white/70 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800">
                موتور OCR: {job.ocr_engine_label}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            پیش از تحلیل هوش مصنوعی، مقادیر عددی، نام فاکتورها، واحدها و دسته‌بندی ریسک را با تصویر برگه مقایسه و در صورت نیاز اصلاح کنید.
          </p>
        </div>

        {hasPages && (
          <div dir="ltr" className="shrink-0 self-start lg:self-auto">
            <SegmentedControl
              aria-label="حالت ویرایش متن OCR"
              value={mode}
              onValueChange={(v) => handleModeChange(v as ReviewMode)}
              style={
                {
                  '--lg-tab-width': '138px',
                  '--lg-tab-height': '36px',
                } as React.CSSProperties
              }
              items={[
                { value: 'combined', label: 'متن یکپارچه' },
                { value: 'per_page', label: 'صفحه‌به‌صفحه' },
              ]}
            />
          </div>
        )}
      </div>

      {/* Warnings / Feedback */}
      {(skippedCount > 0 || !effectiveCombinedText) && (
        <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs leading-relaxed text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <div>
            {!effectiveCombinedText ? (
              <span>
                متنی از تصاویر استخراج نشد. می‌توانید متن را به‌صورت دستی در کادر زیر وارد کنید یا با دکمه «استخراج مجدد OCR» دوباره تلاش کنید.
              </span>
            ) : (
              <span>
                {toPersianDigits(skippedCount)} صفحه به دلیل وضوح پایین یا فیلتر کیفیت به‌صورت خودکار رد شده است. می‌توانید تصویر آن صفحه را بررسی و متن را دستی اضافه کنید.
              </span>
            )}
          </div>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`mt-4 flex items-center gap-2 rounded-2xl border px-4 py-3 text-xs font-semibold ${
            feedback.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
              : 'border-rose-200 bg-rose-50/90 text-rose-800'
          }`}
        >
          {feedback.kind === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Main Comparison Grid */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Image Viewer Column */}
        {hasPages && (
          <GlassCard className="flex flex-col rounded-2xl p-4 sm:p-5 lg:col-span-5">
            <div className="flex items-center justify-between gap-2 border-b border-slate-900/10 pb-3">
              <div className="text-xs font-bold text-slate-900">
                تصویر مرجع برگه آزمایش
                {activePage && typeof activePage.qualityScore === 'number' && (
                  <span className="mr-2 font-normal text-slate-500 tabular-nums">
                    (وضوح: {toPersianDigits(activePage.qualityScore)}٪)
                  </span>
                )}
              </div>

              <Button
                variant="glass"
                icon={
                  zoomed ? (
                    <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                  )
                }
                onClick={() => setZoomed((z) => !z)}
                className="!min-h-[32px] !px-2.5 !py-1 !text-[11px]"
              >
                {zoomed ? 'نمای کامل' : 'بزرگ‌نمایی'}
              </Button>
            </div>

            {/* Page Switcher Tabs */}
            {job.pages.length > 1 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {job.pages.map((p) => {
                  const selected = p.pageNumber === activePage?.pageNumber;
                  const isSkipped = p.status === 'skipped';
                  return (
                    <button
                      key={p.pageNumber}
                      type="button"
                      onClick={() => setActivePageNum(p.pageNumber)}
                      className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        selected
                          ? 'border-teal-700/45 bg-white/95 text-teal-900 shadow-sm'
                          : 'border-white/75 bg-white/45 text-slate-600 hover:bg-white/75'
                      }`}
                    >
                      {isSkipped ? (
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                      )}
                      <span>صفحه {toPersianDigits(p.pageNumber)}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {activePage && (
              <div className="lab-glass-well mt-3 flex-1 overflow-auto rounded-xl p-2 max-h-[540px]">
                <img
                  src={activePage.url}
                  alt={`تصویر صفحه ${toPersianDigits(activePage.pageNumber)}`}
                  className={`mx-auto rounded-lg object-contain transition-all ${
                    zoomed ? 'w-[175%] max-w-none' : 'w-full'
                  }`}
                />
              </div>
            )}

            {activePage?.status === 'skipped' && activePage.skipReasonFa && (
              <p className="mt-2.5 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-[11px] font-medium text-amber-900">
                دلیل رد خودکار این صفحه: {activePage.skipReasonFa}
              </p>
            )}
          </GlassCard>
        )}

        {/* Editable OCR Text Column */}
        <GlassCard
          className={`flex flex-col justify-between rounded-2xl p-4 sm:p-5 ${
            hasPages ? 'lg:col-span-7' : 'lg:col-span-12'
          }`}
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-900/10 pb-3">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <FileCheck2 className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>
                  {mode === 'per_page' && activePage
                    ? `متن استخراج‌شده صفحه ${toPersianDigits(activePage.pageNumber)}`
                    : 'متن یکپارچه ارسالی به هوش مصنوعی'}
                </span>
              </div>

              <div className="flex items-center gap-3 text-[11px] text-slate-500 tabular-nums">
                <span>{toPersianDigits(lineCount)} خط</span>
                <span aria-hidden="true">·</span>
                <span>{toPersianDigits(charCount)} نویسه</span>
              </div>
            </div>

            <div className="lab-glass-well mt-3 rounded-2xl p-3">
              {mode === 'per_page' && activePage ? (
                <textarea
                  dir="auto"
                  aria-label={`ویرایش متن صفحه ${activePage.pageNumber}`}
                  value={pageTexts[activePage.pageNumber] ?? ''}
                  onChange={(e) =>
                    handlePageTextChange(activePage.pageNumber, e.target.value)
                  }
                  rows={18}
                  spellCheck={false}
                  placeholder="متن استخراج‌شده این صفحه خالی است؛ در صورت نیاز می‌توانید متن یا مقادیر را اینجا وارد کنید..."
                  className="w-full resize-y bg-transparent p-2 font-mono text-xs leading-relaxed text-slate-800 outline-none"
                />
              ) : (
                <textarea
                  dir="auto"
                  aria-label="ویرایش متن یکپارچه آزمایش"
                  value={combinedText}
                  onChange={(e) => handleCombinedTextChange(e.target.value)}
                  rows={18}
                  spellCheck={false}
                  placeholder="متن آزمایش را بررسی یا ویرایش کنید..."
                  className="w-full resize-y bg-transparent p-2 font-mono text-xs leading-relaxed text-slate-800 outline-none"
                />
              )}
            </div>

            <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
              نکته: به صحت نقاط اعشار (مثل ۶.۸)، علامت‌های بزرگ‌تر/کوچک‌تر، واحدها و اعداد ریسک تریزومی (مثل 1/10000) دقت کنید.
            </p>
          </div>

          {/* Action Bar */}
          <div className="mt-5 flex flex-col gap-3 border-t border-slate-900/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="glass"
                icon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                onClick={onBackToDashboard}
                className="text-xs"
              >
                بازگشت به داشبورد
              </Button>

              {hasPages && (
                <Button
                  variant="glass"
                  icon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => onReextractOcr(job.id)}
                  className="text-xs"
                >
                  استخراج مجدد OCR
                </Button>
              )}

              <Button
                variant="glass"
                disabled={savingDraft}
                icon={
                  savingDraft ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Save className="h-4 w-4" aria-hidden="true" />
                  )
                }
                onClick={handleSaveDraft}
                className="text-xs"
              >
                ذخیره موقت
              </Button>
            </div>

            <Button
              variant="filled"
              disabled={submitting || !effectiveCombinedText}
              icon={
                submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                )
              }
              onClick={handleConfirmAndAnalyze}
              className="shrink-0 justify-center"
            >
              {submitting
                ? 'در حال ارسال برای تحلیل...'
                : 'تایید متن و شروع تحلیل هوشمند'}
            </Button>
          </div>
        </GlassCard>
      </div>
    </section>
  );
}
