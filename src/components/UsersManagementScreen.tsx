import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Button, Input, SearchField, SegmentedControl } from 'glisse';
import { GlassCard } from './GlassCard';
import {
  KeyRound,
  Loader2,
  Phone,
  Plus,
  Receipt,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import type { PaymentRecord, UserPublic, UserRole } from '../types/lab';
import { apiFetch } from '../utils/apiClient';
import { formatShamsiDate, toPersianDigits } from '../utils/formatters';

function formatToman(amount: number): string {
  return `${toPersianDigits(amount.toLocaleString('en-US'))} تومان`;
}

export function UsersManagementScreen() {
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newRole, setNewRole] = useState<UserRole>('patient');
  const [newFullName, setNewFullName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [initialCredits, setInitialCredits] = useState('1');
  const [creating, setCreating] = useState(false);
  const [grantingUserId, setGrantingUserId] = useState<string | null>(null);

  const loadDirectory = useCallback(async () => {
    try {
      const res = await apiFetch('/api/users/');
      if (!res.ok) throw new Error('خطا در دریافت فهرست کاربران');
      const data = (await res.json()) as {
        users: UserPublic[];
        payments: PaymentRecord[];
      };
      setUsers(data.users || []);
      setPayments(data.payments || []);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'دریافت کاربران با خطا مواجه شد.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  const counts = useMemo(() => {
    let operators = 0;
    let patients = 0;
    for (const u of users) {
      if (u.role === 'operator') operators += 1;
      else patients += 1;
    }
    return { total: users.length, operators, patients };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.fullName.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        (u.phone || '').toLowerCase().includes(q)
    );
  }, [users, search]);

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const creditsNum = Number.parseInt(initialCredits, 10);
      const res = await apiFetch('/api/users/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: newRole,
          fullName: newFullName,
          username: newUsername,
          phone: newPhone || undefined,
          password: newPassword,
          initialCredits:
            newRole === 'patient' && Number.isFinite(creditsNum)
              ? creditsNum
              : 0,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'خطا در ایجاد کاربر جدید');
      }
      setUsers((prev) => [data.user as UserPublic, ...prev]);
      setNewFullName('');
      setNewUsername('');
      setNewPhone('');
      setNewPassword('');
      setInitialCredits('1');
      setShowCreateForm(false);
      toast.success('حساب کاربری جدید با موفقیت ایجاد شد.');
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'ایجاد حساب کاربری ناموفق بود.'
      );
    } finally {
      setCreating(false);
    }
  };

  const handleGrantCredits = async (
    targetUserId: string,
    planId: 'pay_per_test' | 'pack_5' | 'monthly_unlimited'
  ) => {
    setGrantingUserId(targetUserId);
    try {
      const res = await apiFetch(
        `/api/users/${encodeURIComponent(targetUserId)}/credits/`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ planId }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'ثبت اعتبار با خطا مواجه شد.');
      }
      const updatedUser = data.user as UserPublic;
      const payment = data.payment as PaymentRecord;
      setUsers((prev) =>
        prev.map((u) => (u.id === updatedUser.id ? updatedUser : u))
      );
      setPayments((prev) => [payment, ...prev]);
      toast.success(`بسته برای «${updatedUser.fullName}» ثبت و فعال شد.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'امکان فعال‌سازی بسته وجود نداشت.'
      );
    } finally {
      setGrantingUserId(null);
    }
  };

  return (
    <section className="px-4 py-6 pb-16 sm:px-6 lg:px-7">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-white/60 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
            مدیریت کاربران و بیماران کلینیک
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600 tabular-nums">
            <span>{toPersianDigits(counts.patients)} بیمار</span>
            <span aria-hidden="true">·</span>
            <span>{toPersianDigits(counts.operators)} اپراتور / منشی</span>
            <span aria-hidden="true">·</span>
            <span>اپراتورها بدون نیاز به پرداخت و اشتراک هستند</span>
          </div>
        </div>

        <Button
          variant="filled"
          icon={<UserPlus className="h-4 w-4" aria-hidden="true" />}
          onClick={() => setShowCreateForm((prev) => !prev)}
          className="shrink-0 self-start sm:self-auto"
        >
          {showCreateForm ? 'بستن فرم افزودن کاربر' : 'افزودن بیمار یا اپراتور'}
        </Button>
      </div>

      {/* Create User Drawer Card */}
      {showCreateForm && (
        <GlassCard className="mt-6 rounded-2xl p-5 sm:p-6">
          <div className="flex flex-col gap-3 border-b border-slate-900/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              ایجاد حساب کاربری جدید
            </h2>
            <div dir="ltr" className="self-start sm:self-auto">
              <SegmentedControl
                aria-label="نقش کاربر جدید"
                value={newRole}
                onValueChange={(v) => setNewRole(v as UserRole)}
                style={
                  {
                    '--lg-tab-width': '114px',
                    '--lg-tab-height': '34px',
                  } as React.CSSProperties
                }
                items={[
                  { value: 'operator', label: 'اپراتور (رایگان)' },
                  { value: 'patient', label: 'بیمار' },
                ]}
              />
            </div>
          </div>

          <form
            onSubmit={handleCreateUser}
            className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2"
          >
            <div>
              <label
                htmlFor="new-user-fullname"
                className="block text-xs font-semibold text-slate-700"
              >
                نام و نام خانوادگی
              </label>
              <div className="mt-1.5">
                <Input
                  id="new-user-fullname"
                  required
                  value={newFullName}
                  onValueChange={setNewFullName}
                  icon={<User className="h-4 w-4" aria-hidden="true" />}
                  placeholder="مثلاً: علی کریمی"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="new-user-username"
                className="block text-xs font-semibold text-slate-700"
              >
                نام کاربری (انگلیسی)
              </label>
              <div className="mt-1.5" dir="ltr">
                <Input
                  id="new-user-username"
                  required
                  value={newUsername}
                  onValueChange={setNewUsername}
                  icon={<User className="h-4 w-4" aria-hidden="true" />}
                  placeholder="ali.karimi"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="new-user-phone"
                className="block text-xs font-semibold text-slate-700"
              >
                شماره تماس (اختیاری)
              </label>
              <div className="mt-1.5" dir="ltr">
                <Input
                  id="new-user-phone"
                  value={newPhone}
                  onValueChange={setNewPhone}
                  icon={<Phone className="h-4 w-4" aria-hidden="true" />}
                  placeholder="09120000000"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="new-user-password"
                className="block text-xs font-semibold text-slate-700"
              >
                رمز عبور اولیه
              </label>
              <div className="mt-1.5" dir="ltr">
                <Input
                  id="new-user-password"
                  type="password"
                  required
                  value={newPassword}
                  onValueChange={setNewPassword}
                  icon={<KeyRound className="h-4 w-4" aria-hidden="true" />}
                  placeholder="حداقل ۶ کاراکتر"
                />
              </div>
            </div>

            {newRole === 'patient' && (
              <div>
                <label
                  htmlFor="new-user-credits"
                  className="block text-xs font-semibold text-slate-700"
                >
                  اعتبار تحلیل اولیه (تعداد آزمایش)
                </label>
                <div className="mt-1.5" dir="ltr">
                  <Input
                    id="new-user-credits"
                    type="number"
                    min="0"
                    max="100"
                    value={initialCredits}
                    onValueChange={setInitialCredits}
                  />
                </div>
              </div>
            )}

            <div className="flex items-end justify-end sm:col-span-2">
              <Button
                type="submit"
                variant="filled"
                disabled={creating}
                icon={
                  creating ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  )
                }
              >
                {creating ? 'در حال ثبت...' : 'ایجاد حساب کاربری'}
              </Button>
            </div>
          </form>
        </GlassCard>
      )}

      {/* Search + Directory */}
      <GlassCard className="mt-6 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col gap-3 border-b border-slate-900/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Users className="h-4 w-4 text-teal-700" aria-hidden="true" />
            <span>فهرست کاربران ثبت‌شده</span>
          </div>

          <div className="w-full sm:w-64">
            <SearchField
              aria-label="جستجو بر اساس نام یا نام کاربری"
              placeholder="جستجوی بیمار یا اپراتور..."
              value={search}
              onValueChange={setSearch}
            />
          </div>
        </div>

        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">
            در حال بارگذاری کاربران...
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            کاربری با این مشخصات یافت نشد.
          </div>
        ) : (
          <div className="mt-3 divide-y divide-slate-900/10">
            {filteredUsers.map((u) => {
              const busy = grantingUserId === u.id;
              return (
                <div
                  key={u.id}
                  className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                      <span>{u.fullName}</span>
                      <span
                        className={`text-xs font-semibold ${
                          u.role === 'operator'
                            ? 'text-teal-700'
                            : 'text-slate-600'
                        }`}
                      >
                        · {u.role === 'operator' ? 'اپراتور کلینیک' : 'بیمار'}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span dir="ltr">
                        @{u.username}
                      </span>
                      {u.phone && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span dir="ltr">
                            {u.phone}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      {u.role === 'operator' ? (
                        <span className="font-medium text-emerald-700">
                          معاف از پرداخت
                        </span>
                      ) : u.hasActiveUnlimited ? (
                        <span className="font-medium text-teal-800">
                          اشتراک نامحدود تا{' '}
                          {u.unlimitedUntil
                            ? formatShamsiDate(u.unlimitedUntil)
                            : '—'}
                        </span>
                      ) : (
                        <span className="font-medium text-slate-700 tabular-nums">
                          {toPersianDigits(u.analysisCredits)} اعتبار تحلیل
                        </span>
                      )}
                    </div>
                  </div>

                  {u.role === 'patient' && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        variant="glass"
                        disabled={busy}
                        onClick={() =>
                          void handleGrantCredits(u.id, 'pay_per_test')
                        }
                        className="!min-h-[34px] !px-3 !text-xs"
                      >
                        +۱ آزمایش (پذیرش)
                      </Button>
                      <Button
                        variant="glass"
                        disabled={busy}
                        onClick={() => void handleGrantCredits(u.id, 'pack_5')}
                        className="!min-h-[34px] !px-3 !text-xs"
                      >
                        +بسته ۵تایی
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>

      {/* Clinic Payments Summary */}
      <GlassCard className="mt-6 rounded-2xl p-5 sm:p-6">
        <div className="flex items-center gap-2 border-b border-slate-900/10 pb-3 text-sm font-bold text-slate-900">
          <Receipt className="h-4 w-4 text-teal-700" aria-hidden="true" />
          <span>دفتر کل تراکنش‌های بیماران</span>
        </div>

        {payments.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            هنوز تراکنشی ثبت نشده است.
          </p>
        ) : (
          <div className="mt-3 divide-y divide-slate-900/10">
            {payments.slice(0, 20).map((pay) => (
              <div
                key={pay.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
              >
                <div>
                  <div className="font-bold text-slate-900">
                    {pay.userName} · {pay.planTitleFa}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-slate-500">
                    <span>{formatShamsiDate(pay.createdAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span dir="ltr">
                      {pay.referenceCode}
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
