import { useCallback, useEffect, useState } from 'react';
import { Button } from 'glisse';
import { GlassCard } from './GlassCard';
import {
  Check,
  CreditCard,
  Loader2,
  Receipt,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  BillingPlanOption,
  PaymentRecord,
  UserPublic,
} from '../types/lab';
import { apiFetch } from '../utils/apiClient';
import { formatShamsiDate, toPersianDigits } from '../utils/formatters';

interface BillingScreenProps {
  user: UserPublic;
  onUserUpdated: (user: UserPublic) => void;
  onGoAddTest: () => void;
}

function formatToman(amount: number): string {
  return `${toPersianDigits(amount.toLocaleString('en-US'))} تومان`;
}

export function BillingScreen({
  user,
  onUserUpdated,
  onGoAddTest,
}: BillingScreenProps) {
  const [plans, setPlans] = useState<BillingPlanOption[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [purchasingPlanId, setPurchasingPlanId] = useState<string | null>(null);

  const loadBilling = useCallback(async () => {
    try {
      const [plansRes, historyRes] = await Promise.all([
        apiFetch('/api/billing/plans/'),
        apiFetch('/api/billing/history/'),
      ]);
      if (plansRes.ok) {
        const pData = (await plansRes.json()) as {
          plans: BillingPlanOption[];
          user: UserPublic;
        };
        setPlans(pData.plans || []);
        if (pData.user) onUserUpdated(pData.user);
      }
      if (historyRes.ok) {
        const hData = (await historyRes.json()) as {
          payments: PaymentRecord[];
        };
        setPayments(hData.payments || []);
      }
    } finally {
      setLoading(false);
    }
  }, [onUserUpdated]);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  const handleCheckout = async (planId: string) => {
    setPurchasingPlanId(planId);
    try {
      const res = await apiFetch('/api/billing/checkout/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'پرداخت با خطا مواجه شد.');
      }
      const typed = data as { user: UserPublic; payment: PaymentRecord };
      onUserUpdated(typed.user);
      setPayments((prev) => [typed.payment, ...prev]);
      toast.success(`طرح «${typed.payment.planTitleFa}» با موفقیت فعال شد.`, {
        description: `کد پیگیری: ${typed.payment.referenceCode}`,
      });
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'امکان تکمیل پرداخت وجود نداشت.'
      );
    } finally {
      setPurchasingPlanId(null);
    }
  };

  if (user.billingExempt) {
    return (
      <section className="px-4 py-6 pb-16 sm:px-6 lg:px-7">
        <GlassCard className="rounded-2xl p-6 sm:p-8">
          <div className="flex items-start gap-3">
            <ShieldCheck
              className="mt-0.5 h-6 w-6 shrink-0 text-teal-700"
              aria-hidden="true"
            />
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                حساب اپراتور کلینیک (رایگان و بدون محدودیت)
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                به‌عنوان منشی یا اپراتور کلینیک، تمامی تحلیل‌ها و ثبت آزمایش‌ها برای شما رایگان است و نیازی به انتخاب طرح یا پرداخت هزینه ندارید. برای شارژ اعتبار بیماران می‌توانید از بخش «کاربران و بیماران» اقدام کنید.
              </p>
            </div>
          </div>
        </GlassCard>
      </section>
    );
  }

  return (
    <section className="px-4 py-6 pb-16 sm:px-6 lg:px-7">
      {/* Header & Current Account Entitlement */}
      <div className="flex flex-col gap-4 border-b border-white/60 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
            تعرفه‌ها و پرداخت هزینه تحلیل
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            برای ثبت و تحلیل هوشمند هر برگه آزمایش، هزینه تک‌آزمایش را بپردازید یا یکی از بسته‌های اقتصادی را انتخاب کنید.
          </p>
        </div>

        {user.canAnalyze && (
          <Button
            variant="filled"
            icon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
            onClick={onGoAddTest}
            className="shrink-0 self-start sm:self-auto"
          >
            ثبت آزمایش جدید
          </Button>
        )}
      </div>

      {/* Current Entitlement Summary */}
      <GlassCard className="mt-6 rounded-2xl p-5 sm:p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <div className="text-xs font-medium text-slate-500">
              وضعیت اشتراک فعلی
            </div>
            <div className="mt-1 text-base font-bold text-slate-900">
              {user.hasActiveUnlimited
                ? 'اشتراک ماهانه نامحدود فعال'
                : user.analysisCredits > 0
                  ? 'اعتبار تحلیل فعال'
                  : 'بدون اعتبار تحلیل'}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-slate-500">
              اعتبار باقی‌مانده
            </div>
            <div className="mt-1 text-base font-bold text-teal-800 tabular-nums">
              {user.hasActiveUnlimited
                ? 'نامحدود'
                : `${toPersianDigits(user.analysisCredits)} آزمایش`}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-slate-500">
              {user.unlimitedUntil ? 'تاریخ پایان اشتراک نامحدود' : 'مجوز ثبت آزمایش'}
            </div>
            <div
              className={`mt-1 text-sm font-bold ${
                user.canAnalyze ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {user.unlimitedUntil
                ? formatShamsiDate(user.unlimitedUntil)
                : user.canAnalyze
                  ? 'آماده ثبت و تحلیل'
                  : 'نیازمند انتخاب طرح یا پرداخت موردی'}
            </div>
          </div>
        </div>
      </GlassCard>

      {/* Plan Selection Cards */}
      {loading ? (
        <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-3">
          {[1, 2, 3].map((k) => (
            <GlassCard key={k} className="h-64 animate-pulse rounded-2xl p-6">
              <div className="h-5 w-1/2 rounded bg-slate-900/10" />
              <div className="mt-4 h-7 w-2/3 rounded bg-slate-900/10" />
            </GlassCard>
          ))}
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-3">
          {plans.map((plan) => {
            const busy = purchasingPlanId === plan.id;
            return (
              <GlassCard
                key={plan.id}
                className={`flex flex-col justify-between rounded-2xl p-5 sm:p-6 ${
                  plan.recommended ? 'ring-2 ring-teal-700/40' : ''
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        {plan.titleFa}
                      </h2>
                      <p className="mt-1 text-xs text-slate-600">
                        {plan.subtitleFa}
                      </p>
                    </div>
                    {plan.recommended && (
                      <span className="text-[11px] font-bold text-teal-700">
                        پیشنهادی
                      </span>
                    )}
                  </div>

                  <div className="mt-5 border-y border-slate-900/10 py-4">
                    <div className="text-2xl font-extrabold text-slate-900 tabular-nums">
                      {formatToman(plan.priceToman)}
                    </div>
                  </div>

                  <ul className="mt-4 space-y-2.5 text-xs leading-relaxed text-slate-700">
                    {plan.featuresFa.map((feat, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <Check
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-700"
                          aria-hidden="true"
                        />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6">
                  <Button
                    variant={plan.recommended ? 'filled' : 'glass'}
                    disabled={purchasingPlanId !== null}
                    icon={
                      busy ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <CreditCard className="h-4 w-4" aria-hidden="true" />
                      )
                    }
                    onClick={() => void handleCheckout(plan.id)}
                    className="w-full justify-center"
                  >
                    {busy ? 'در حال ثبت پرداخت...' : 'پرداخت و فعال‌سازی'}
                  </Button>
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}

      {/* Payment Receipts Ledger */}
      <GlassCard className="mt-8 rounded-2xl p-5 sm:p-6">
        <div className="flex items-center gap-2 border-b border-slate-900/10 pb-3 text-sm font-bold text-slate-900">
          <Receipt className="h-4 w-4 text-teal-700" aria-hidden="true" />
          <span>سوابق پرداخت شما</span>
        </div>

        {payments.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            هنوز تراکنش پرداختی برای حساب شما ثبت نشده است.
          </p>
        ) : (
          <div className="mt-3 divide-y divide-slate-900/10">
            {payments.map((pay) => (
              <div
                key={pay.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900">
                    {pay.planTitleFa}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-slate-500">
                    <span>{formatShamsiDate(pay.createdAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span dir="ltr">
                      {pay.referenceCode}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {pay.paymentMethod === 'clinic_counter'
                        ? 'ثبت در پذیرش کلینیک'
                        : 'پرداخت آنلاین'}
                    </span>
                  </div>
                </div>

                <div className="font-bold text-teal-800 tabular-nums">
                  {formatToman(pay.amountToman)}
                </div>
              </div>
            ))}
          </div>
        )}
      </GlassCard>
    </section>
  );
}
