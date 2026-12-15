import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, SearchField, SegmentedControl, Switch } from 'glisse';
import { GlassCard } from './GlassCard';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Download,
  Info,
  Loader2,
  RefreshCw,
  ScrollText,
  Server,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  SystemDiagnosticsSummary,
  SystemLogEntry,
  SystemLogLevel,
  SystemLogsResponse,
} from '../types/lab';
import { apiFetch } from '../utils/apiClient';
import { formatShamsiDate, toPersianDigits } from '../utils/formatters';

type LevelFilter = 'all' | 'error' | 'warn' | 'info';

const SOURCE_LABELS: Record<string, string> = {
  all: 'همه بخش‌ها',
  llm: 'هوش مصنوعی (LLM)',
  ocr: 'خوانش متن (OCR)',
  pipeline: 'صف پردازش',
  api: 'درخواست‌های API',
  auth: 'ورود و احراز هویت',
  proxy: 'پروکسی Django',
  settings: 'تنظیمات و آزمون اتصال',
  storage: 'ذخیره‌سازی',
  ws: 'وب‌سوکت',
  system: 'سیستم',
};

function formatLogTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const shamsi = formatShamsiDate(iso);
  const time = new Intl.DateTimeFormat('fa-IR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
  return `${shamsi} · ${time}`;
}

function getLevelMeta(level: SystemLogLevel): {
  label: string;
  badgeClass: string;
  borderClass: string;
  icon: typeof AlertCircle;
} {
  switch (level) {
    case 'error':
      return {
        label: 'خطا',
        badgeClass: 'bg-rose-100 text-rose-800 border-rose-200',
        borderClass: 'border-r-4 border-r-rose-500',
        icon: AlertCircle,
      };
    case 'warn':
      return {
        label: 'هشدار',
        badgeClass: 'bg-amber-100 text-amber-900 border-amber-200',
        borderClass: 'border-r-4 border-r-amber-500',
        icon: AlertTriangle,
      };
    case 'debug':
      return {
        label: 'جزئیات',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
        borderClass: 'border-r-4 border-r-slate-400',
        icon: Info,
      };
    default:
      return {
        label: 'اطلاع',
        badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
        borderClass: 'border-r-4 border-r-teal-500',
        icon: Info,
      };
  }
}

export function SystemLogsScreen() {
  const [logs, setLogs] = useState<SystemLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [backendMode, setBackendMode] = useState<'django' | 'express'>('express');
  const [diagnostics, setDiagnostics] = useState<SystemDiagnosticsSummary | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  const loadLogs = useCallback(
    async (silent = false) => {
      if (!silent) setRefreshing(true);
      try {
        const params = new URLSearchParams();
        if (levelFilter !== 'all') params.set('level', levelFilter);
        if (sourceFilter !== 'all') params.set('source', sourceFilter);
        if (searchQuery.trim()) params.set('q', searchQuery.trim());
        params.set('limit', '300');

        const res = await apiFetch(`/api/logs/?${params.toString()}`);
        if (!res.ok) {
          throw new Error('خطا در دریافت لاگ‌های سیستم');
        }
        const data = (await res.json()) as SystemLogsResponse;
        setLogs(data.logs || []);
        setTotal(data.total || 0);
        setBackendMode(data.backendMode || 'express');
        setDiagnostics(data.diagnostics || null);
      } catch (err) {
        if (!silent) {
          toast.error(
            err instanceof Error ? err.message : 'دریافت لاگ‌ها ناموفق بود.'
          );
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [levelFilter, sourceFilter, searchQuery]
  );

  useEffect(() => {
    void loadLogs(false);
  }, [loadLogs]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void loadLogs(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, loadLogs]);

  const counts = useMemo(() => {
    let errors = 0;
    let warns = 0;
    for (const item of logs) {
      if (item.level === 'error') errors += 1;
      else if (item.level === 'warn') warns += 1;
    }
    return { errors, warns };
  }, [logs]);

  const handleCopyEntry = async (entry: SystemLogEntry) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(entry, null, 2));
      setCopiedId(entry.id);
      toast.success('جزئیات لاگ کپی شد.');
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === entry.id ? null : prev));
      }, 1800);
    } catch {
      toast.error('امکان کپی در کلیپ‌بورد وجود نداشت.');
    }
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      backendMode,
      diagnostics,
      total,
      logs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `labpoc-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleClearLogs = async () => {
    setClearing(true);
    try {
      const res = await apiFetch('/api/logs/', { method: 'DELETE' });
      if (!res.ok) {
        throw new Error('پاکسازی لاگ‌ها ناموفق بود.');
      }
      setConfirmClear(false);
      setExpandedId(null);
      toast.success('لاگ‌های سیستم پاکسازی شد.');
      await loadLogs(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در پاکسازی لاگ‌ها.');
    } finally {
      setClearing(false);
    }
  };

  return (
    <section className="px-4 py-6 pb-16 sm:px-6 lg:px-7">
      {/* Page Header */}
      <div className="flex flex-col gap-4 border-b border-white/60 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
            لاگ‌ها و عیب‌یابی سیستم
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600 tabular-nums">
            <span>{toPersianDigits(total)} رویداد ثبت‌شده</span>
            <span aria-hidden="true">·</span>
            <span className={counts.errors > 0 ? 'font-semibold text-rose-700' : ''}>
              {toPersianDigits(counts.errors)} خطا
            </span>
            <span aria-hidden="true">·</span>
            <span>{toPersianDigits(counts.warns)} هشدار</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 rounded-xl border border-slate-900/10 bg-white/60 px-3 py-1.5 text-xs font-medium text-slate-700">
            <Switch
              checked={autoRefresh}
              onCheckedChange={setAutoRefresh}
              aria-label="به‌روزرسانی خودکار"
            />
            <span>به‌روزرسانی خودکار</span>
          </div>

          <Button
            variant="glass"
            onClick={() => void loadLogs(false)}
            disabled={refreshing}
            icon={
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            }
          >
            به‌روزرسانی
          </Button>

          <Button
            variant="glass"
            onClick={handleExportJson}
            disabled={logs.length === 0}
            icon={<Download className="h-4 w-4" aria-hidden="true" />}
          >
            خروجی JSON
          </Button>

          {!confirmClear ? (
            <Button
              variant="glass"
              onClick={() => setConfirmClear(true)}
              icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
            >
              پاکسازی
            </Button>
          ) : (
            <div className="flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1">
              <span className="text-xs font-semibold text-rose-800">
                پاک شود؟
              </span>
              <Button
                variant="filled"
                onClick={() => void handleClearLogs()}
                disabled={clearing}
              >
                {clearing ? 'در حال حذف...' : 'بله، حذف'}
              </Button>
              <Button
                variant="glass"
                onClick={() => setConfirmClear(false)}
                disabled={clearing}
              >
                انصراف
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Active Server & Env Diagnostics */}
      {diagnostics && (
        <GlassCard className="mt-5 rounded-2xl p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-900/10 pb-3">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <Server className="h-4 w-4 text-teal-700" aria-hidden="true" />
              <span>وضعیت پیکربندی فعال سرور</span>
            </div>
            <span className="rounded-lg border border-slate-900/10 bg-white/75 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
              {backendMode === 'django' ? 'Django + Celery' : 'Express Standalone'}
            </span>
          </div>

          <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="lab-glass-well rounded-xl p-3">
              <div className="text-[11px] font-medium text-slate-500">
                مدل هوش مصنوعی
              </div>
              <div dir="ltr" className="mt-1 truncate text-xs font-bold text-slate-900 text-right">
                {diagnostics.llmModel || '—'}
              </div>
              <div dir="ltr" className="mt-0.5 truncate text-[11px] text-slate-500 text-right">
                {diagnostics.provider}
              </div>
            </div>

            <div className="lab-glass-well rounded-xl p-3">
              <div className="text-[11px] font-medium text-slate-500">
                نشانی سرور مدل (Base URL)
              </div>
              <div dir="ltr" className="mt-1 truncate text-xs font-semibold text-slate-900 text-right">
                {diagnostics.llmBaseUrl || 'تنظیم نشده'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                موتور OCR: {diagnostics.ocrEngine}
              </div>
            </div>

            <div className="lab-glass-well rounded-xl p-3">
              <div className="text-[11px] font-medium text-slate-500">
                وضعیت کلید API مدل
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-xs font-bold">
                {diagnostics.apiKeyConfigured ? (
                  <span className="text-emerald-700">تنظیم شده روی سرور</span>
                ) : (
                  <span className="flex items-center gap-1 text-rose-700">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    تنظیم نشده (خطای 401/403 محتمل)
                  </span>
                )}
              </div>
              <div dir="ltr" className="mt-0.5 truncate text-[11px] text-slate-500 text-right">
                {diagnostics.apiKeyEnvVar}
              </div>
            </div>

            <div className="lab-glass-well rounded-xl p-3">
              <div className="text-[11px] font-medium text-slate-500">
                کلیدهای OCR سرور
              </div>
              <div className="mt-1 space-y-0.5 text-[11px] text-slate-700">
                <div>
                  Azure:{' '}
                  <span className={diagnostics.azureKeyConfigured ? 'font-bold text-emerald-700' : 'text-slate-500'}>
                    {diagnostics.azureKeyConfigured ? 'فعال' : 'تنظیم نشده'}
                  </span>
                </div>
                <div>
                  Google Vision:{' '}
                  <span className={diagnostics.googleVisionKeyConfigured ? 'font-bold text-emerald-700' : 'text-slate-500'}>
                    {diagnostics.googleVisionKeyConfigured ? 'فعال' : 'تنظیم نشده'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </GlassCard>
      )}

      {/* Filters Toolbar */}
      <GlassCard className="mt-4 rounded-2xl p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
            <div className="min-w-[220px] flex-1">
              <SearchField
                value={searchQuery}
                onValueChange={setSearchQuery}
                placeholder="جستجو بر اساس متن خطا، کد 403، شناسه آزمایش یا نام کاربر..."
              />
            </div>

            <select
              aria-label="فیلتر بخش سیستم"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="h-9 rounded-xl border border-slate-900/15 bg-white/85 px-3 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              {Object.entries(SOURCE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div dir="ltr" className="shrink-0 self-start lg:self-auto">
            <SegmentedControl
              aria-label="فیلتر سطح لاگ"
              value={levelFilter}
              onValueChange={(v) => setLevelFilter(v as LevelFilter)}
              style={
                {
                  '--lg-tab-width': '84px',
                  '--lg-tab-height': '34px',
                } as React.CSSProperties
              }
              items={[
                { value: 'info', label: 'اطلاع' },
                { value: 'warn', label: 'هشدار' },
                { value: 'error', label: 'خطا' },
                { value: 'all', label: 'همه' },
              ]}
            />
          </div>
        </div>
      </GlassCard>

      {/* Logs Feed */}
      <div className="mt-4 space-y-2.5">
        {loading ? (
          <GlassCard className="flex items-center justify-center gap-2 rounded-2xl p-10 text-sm text-slate-600">
            <Loader2 className="h-4 w-4 animate-spin text-teal-700" aria-hidden="true" />
            <span>در حال بارگذاری لاگ‌های سیستم...</span>
          </GlassCard>
        ) : logs.length === 0 ? (
          <GlassCard className="flex flex-col items-center justify-center rounded-2xl p-10 text-center">
            <ScrollText className="h-8 w-8 text-slate-400" aria-hidden="true" />
            <p className="mt-2.5 text-sm font-semibold text-slate-800">
              رویدادی مطابق با فیلترهای انتخابی یافت نشد
            </p>
            <p className="mt-1 text-xs text-slate-500">
              هر زمان خطای OCR، خطای اتصال به مدل، یا درخواست ناموفقی رخ دهد، جزئیات دقیق آن در اینجا ثبت می‌شود.
            </p>
          </GlassCard>
        ) : (
          logs.map((entry) => {
            const meta = getLevelMeta(entry.level);
            const LevelIcon = meta.icon;
            const isExpanded = expandedId === entry.id;
            const hasExtra = Boolean(entry.details || entry.traceback);

            return (
              <GlassCard
                key={entry.id}
                className={`rounded-2xl p-4 transition-all ${meta.borderClass}`}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
                      >
                        <LevelIcon className="h-3 w-3" aria-hidden="true" />
                        <span>{meta.label}</span>
                      </span>

                      <span className="rounded-lg border border-slate-900/10 bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        {SOURCE_LABELS[entry.source] || entry.source}
                      </span>

                      {typeof entry.statusCode === 'number' && (
                        <span
                          dir="ltr"
                          className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                            entry.statusCode >= 500
                              ? 'border-rose-200 bg-rose-50 text-rose-800'
                              : entry.statusCode >= 400
                                ? 'border-amber-200 bg-amber-50 text-amber-900'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          }`}
                        >
                          HTTP {entry.statusCode}
                        </span>
                      )}

                      {entry.method && entry.path && (
                        <span
                          dir="ltr"
                          className="max-w-full truncate text-[11px] font-medium text-slate-600"
                        >
                          {entry.method} {entry.path}
                        </span>
                      )}

                      {typeof entry.durationMs === 'number' && (
                        <span
                          dir="ltr"
                          className="text-[11px] text-slate-500 tabular-nums"
                        >
                          {entry.durationMs}ms
                        </span>
                      )}
                    </div>

                    <p className="mt-2 break-words text-xs font-semibold leading-relaxed text-slate-900 sm:text-sm">
                      {entry.message}
                    </p>

                    <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                      <span className="tabular-nums">
                        {formatLogTime(entry.timestamp)}
                      </span>
                      {entry.jobId && (
                        <span dir="ltr" className="truncate">
                          Job: {entry.jobId}
                        </span>
                      )}
                      {entry.username && (
                        <span dir="ltr" className="truncate">
                          User: {entry.username}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5 self-end sm:self-start">
                    <button
                      type="button"
                      onClick={() => void handleCopyEntry(entry)}
                      title="کپی جزئیات JSON"
                      className="flex h-8 items-center gap-1 rounded-lg border border-slate-900/10 bg-white/75 px-2.5 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                    >
                      {copiedId === entry.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>کپی</span>
                    </button>

                    {hasExtra && (
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() =>
                          setExpandedId((prev) =>
                            prev === entry.id ? null : entry.id
                          )
                        }
                        className="flex h-8 items-center gap-1 rounded-lg border border-slate-900/10 bg-white/75 px-2.5 text-[11px] font-semibold text-teal-800 transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                      >
                        <span>{isExpanded ? 'بستن جزئیات' : 'جزئیات کامل'}</span>
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && hasExtra && (
                  <div className="mt-3 space-y-2.5 border-t border-slate-900/10 pt-3">
                    {entry.details && (
                      <div>
                        <div className="mb-1 text-[11px] font-semibold text-slate-600">
                          جزئیات درخواست و پاسخ (Details)
                        </div>
                        <pre
                          dir="ltr"
                          className="max-h-72 overflow-auto rounded-xl border border-slate-200 bg-slate-950/[0.04] p-3 text-left text-xs leading-relaxed text-slate-800 whitespace-pre-wrap break-all"
                        >
                          {JSON.stringify(entry.details, null, 2)}
                        </pre>
                      </div>
                    )}

                    {entry.traceback && (
                      <div>
                        <div className="mb-1 text-[11px] font-semibold text-rose-700">
                          ردیابی خطا (Traceback)
                        </div>
                        <pre
                          dir="ltr"
                          className="max-h-72 overflow-auto rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-left text-xs leading-relaxed text-rose-900 whitespace-pre-wrap break-words"
                        >
                          {entry.traceback}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </GlassCard>
            );
          })
        )}
      </div>
    </section>
  );
}
