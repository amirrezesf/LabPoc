import { useState, type FormEvent } from 'react';
import { Button, Input, SegmentedControl } from 'glisse';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { GlassCard } from './GlassCard';
import {
  ArrowLeft,
  ArrowRight,
  FileSearch,
  FlaskConical,
  KeyRound,
  Loader2,
  Phone,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  AuthSessionResponse,
  AuthStatusResponse,
  UserPublic,
} from '../types/lab';

type AuthMode =
  | 'patient_login'
  | 'patient_register'
  | 'operator_login'
  | 'operator_bootstrap';

interface AuthScreenProps {
  authStatus: AuthStatusResponse;
  onAuthenticated: (token: string, user: UserPublic) => void;
  onRefreshStatus: () => Promise<void>;
}

const TRANSITION_EASE = [0.22, 1, 0.36, 1] as const;

const portalSlideVariants = {
  enter: (dir: number) => ({
    opacity: 0,
    x: dir * 20,
    filter: 'blur(4px)',
  }),
  center: {
    opacity: 1,
    x: 0,
    filter: 'blur(0px)',
    transition: {
      duration: 0.28,
      ease: TRANSITION_EASE,
    },
  },
  exit: (dir: number) => ({
    opacity: 0,
    x: dir * -20,
    filter: 'blur(4px)',
    transition: {
      duration: 0.2,
      ease: TRANSITION_EASE,
    },
  }),
};

const subModeHeaderVariants = {
  enter: (dir: number) => ({
    opacity: 0,
    y: dir * 8,
  }),
  center: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.22,
      ease: TRANSITION_EASE,
    },
  },
  exit: (dir: number) => ({
    opacity: 0,
    y: dir * -8,
    transition: {
      duration: 0.16,
      ease: TRANSITION_EASE,
    },
  }),
};

function getInitialPortal(): 'patient' | 'operator' {
  if (typeof window === 'undefined') return 'patient';
  const params = new URLSearchParams(window.location.search);
  if (
    params.get('portal') === 'operator' ||
    window.location.hash === '#operator'
  ) {
    return 'operator';
  }
  return 'patient';
}

export function AuthScreen({
  authStatus,
  onAuthenticated,
  onRefreshStatus,
}: AuthScreenProps) {
  const [rolePortal, setRolePortal] = useState<'patient' | 'operator'>(
    getInitialPortal
  );
  const [portalDirection, setPortalDirection] = useState(1);
  const [patientSubMode, setPatientSubMode] = useState<'login' | 'register'>(
    'login'
  );
  const [subModeDirection, setSubModeDirection] = useState(1);

  const defaultOperatorUsername = authStatus.defaultOperatorUsername || 'root';

  const [username, setUsername] = useState(() =>
    getInitialPortal() === 'operator' &&
    (authStatus.needsOperatorBootstrap || authStatus.operatorEnvActive)
      ? authStatus.defaultOperatorUsername || 'root'
      : ''
  );
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeMode: AuthMode =
    rolePortal === 'operator'
      ? authStatus.needsOperatorBootstrap
        ? 'operator_bootstrap'
        : 'operator_login'
      : patientSubMode === 'register'
        ? 'patient_register'
        : 'patient_login';

  const switchPortal = (next: 'patient' | 'operator') => {
    if (next === rolePortal) return;
    setPortalDirection(next === 'operator' ? -1 : 1);
    setRolePortal(next);
    setErrorMsg(null);
    setPassword('');
    if (
      next === 'operator' &&
      (authStatus.needsOperatorBootstrap || authStatus.operatorEnvActive) &&
      !username
    ) {
      setUsername(defaultOperatorUsername);
    } else if (
      next === 'patient' &&
      (username === defaultOperatorUsername || username === 'operator')
    ) {
      setUsername('');
    }
  };

  const switchPatientSubMode = (next: 'login' | 'register') => {
    if (next === patientSubMode) return;
    setSubModeDirection(next === 'register' ? 1 : -1);
    setPatientSubMode(next);
    setErrorMsg(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);

    try {
      let endpoint = '/api/auth/login/';
      let payload: Record<string, unknown> = { username, password };

      if (activeMode === 'patient_login') {
        endpoint = '/api/auth/login/';
        payload = { username, password, expectedRole: 'patient' };
      } else if (activeMode === 'patient_register') {
        endpoint = '/api/auth/register/';
        payload = { username, fullName, phone, password };
      } else if (activeMode === 'operator_login') {
        endpoint = '/api/auth/login/';
        payload = { username, password, expectedRole: 'operator' };
      } else if (activeMode === 'operator_bootstrap') {
        endpoint = '/api/auth/bootstrap-operator/';
        payload = { username, fullName, password };
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'ورود به حساب با خطا مواجه شد.');
      }

      const session = data as AuthSessionResponse;
      if (activeMode === 'operator_bootstrap') {
        await onRefreshStatus();
        toast.success('حساب اپراتور کلینیک با موفقیت راه‌اندازی شد.');
      } else if (activeMode === 'patient_register') {
        toast.success('حساب کاربری شما ایجاد شد. خوش آمدید!');
      } else {
        toast.success(`خوش آمدید، ${session.user.fullName}`);
      }

      onAuthenticated(session.token, session.user);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'خطا در برقراری ارتباط با سرور.'
      );
      setSubmitting(false);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-full items-center justify-center px-4 py-8 sm:px-6">
        <div className="grid w-full max-w-4xl grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Right Brand & Context Panel */}
          <GlassCard className="flex flex-col justify-between overflow-hidden rounded-[24px] p-6 sm:p-8 lg:col-span-5">
            <div>
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-[0_8px_20px_rgba(15,118,110,0.32)]">
                  <FlaskConical className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
                    لب‌پاک
                  </h1>
                  <p className="text-xs font-medium text-slate-600">
                    سامانه هوشمند خوانش و تحلیل برگه‌های آزمایش
                  </p>
                </div>
              </div>

              <AnimatePresence mode="wait" custom={portalDirection} initial={false}>
                {rolePortal === 'operator' ? (
                  <motion.div
                    key="context-operator"
                    custom={portalDirection}
                    variants={portalSlideVariants}
                    initial="enter"
                    animate="center"
                    exit="exit"
                    className="mt-7 space-y-4"
                  >
                    <div className="lab-glass-well rounded-2xl p-4">
                      <div className="flex items-center gap-2 text-xs font-bold text-teal-900">
                        <Stethoscope
                          className="h-4 w-4 text-teal-700"
                          aria-hidden="true"
                        />
                        <span>پنل اختصاصی اپراتور و منشی کلینیک</span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                        دسترسی کامل و رایگان به ثبت برگه‌های آزمایش بیماران، مدیریت حساب‌ها و تنظیمات مدل هوش مصنوعی و OCR بدون نیاز به خرید اشتراک.
                      </p>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="context-patient"
                    custom={portalDirection}
                    variants={portalSlideVariants}
                    initial="enter"
                    animate="center"
                    exit="exit"
                    className="mt-7 space-y-3.5"
                  >
                    <div className="lab-glass-well rounded-2xl p-4">
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                        <FileSearch
                          className="h-4 w-4 text-teal-700"
                          aria-hidden="true"
                        />
                        <span>استخراج خودکار مقادیر برگه آزمایش</span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                        تصویر برگه آزمایش خود را بارگذاری کنید تا مقادیر عددی، واحدها و محدوده‌های مرجع با دقت خوانده شوند.
                      </p>
                    </div>

                    <div className="lab-glass-well rounded-2xl p-4">
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                        <Sparkles
                          className="h-4 w-4 text-teal-700"
                          aria-hidden="true"
                        />
                        <span>تفسیر ساده و قابل فهم به زبان فارسی</span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                        دریافت خلاصه وضعیت سلامت، نکات تکمیلی و پیگیری آزمایش‌های غربالگری بارداری و چکاپ در آرشیو شخصی.
                      </p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <p className="mt-6 border-t border-slate-900/10 pt-4 text-[11px] leading-relaxed text-slate-500">
              تمامی تصاویر و نتایج آزمایش به‌صورت محرمانه و اختصاصی در حساب شما نگهداری می‌شوند.
            </p>
          </GlassCard>

          {/* Left Authentication Form */}
          <GlassCard className="flex flex-col justify-between overflow-hidden rounded-[24px] p-6 sm:p-8 lg:col-span-7">
            <div>
              <div className="flex flex-col gap-4 border-b border-slate-900/10 pb-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <AnimatePresence
                    mode="wait"
                    custom={subModeDirection}
                    initial={false}
                  >
                    <motion.div
                      key={activeMode}
                      custom={subModeDirection}
                      variants={subModeHeaderVariants}
                      initial="enter"
                      animate="center"
                      exit="exit"
                    >
                      <h2 className="text-lg font-bold text-slate-900">
                        {activeMode === 'operator_bootstrap'
                          ? 'راه‌اندازی اولیه حساب اپراتور'
                          : activeMode === 'operator_login'
                            ? 'ورود اپراتور / منشی کلینیک'
                            : activeMode === 'patient_register'
                              ? 'ثبت‌نام بیمار جدید'
                              : 'ورود به حساب کاربری'}
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {activeMode === 'operator_bootstrap'
                          ? 'برای شروع کار کلینیک، نخستین حساب اپراتور را ایجاد کنید.'
                          : activeMode === 'operator_login'
                            ? 'ورود به میز کار کلینیک با دسترسی رایگان و کامل'
                            : activeMode === 'patient_register'
                              ? 'حساب شخصی بسازید و برگه‌های آزمایش خود را تحلیل کنید.'
                              : 'برای مشاهده سوابق آزمایش و ثبت برگه جدید وارد شوید.'}
                      </p>
                    </motion.div>
                  </AnimatePresence>
                </div>

                <AnimatePresence initial={false}>
                  {rolePortal === 'patient' && (
                    <motion.div
                      key="patient-submode-toggle"
                      initial={{ opacity: 0, scale: 0.94 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.94 }}
                      transition={{ duration: 0.2, ease: TRANSITION_EASE }}
                      dir="ltr"
                      className="shrink-0 self-start sm:self-auto"
                    >
                      <SegmentedControl
                        aria-label="حالت ورود یا ثبت‌نام"
                        value={patientSubMode}
                        onValueChange={(v) =>
                          switchPatientSubMode(v as 'login' | 'register')
                        }
                        style={
                          {
                            '--lg-tab-width': '104px',
                            '--lg-tab-height': '36px',
                          } as React.CSSProperties
                        }
                        items={[
                          { value: 'register', label: 'ثبت‌نام' },
                          { value: 'login', label: 'ورود' },
                        ]}
                      />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <AnimatePresence initial={false}>
                {activeMode === 'operator_login' && authStatus.operatorEnvActive && (
                  <motion.div
                    key="operator-env-banner"
                    initial={{ opacity: 0, height: 0, y: -6 }}
                    animate={{ opacity: 1, height: 'auto', y: 0 }}
                    exit={{ opacity: 0, height: 0, y: -6 }}
                    transition={{ duration: 0.24, ease: TRANSITION_EASE }}
                    className="overflow-hidden"
                  >
                    <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-teal-200 bg-teal-50/75 px-3.5 py-2.5 text-xs leading-relaxed text-teal-900">
                      <ShieldCheck
                        className="mt-0.5 h-4 w-4 shrink-0 text-teal-700"
                        aria-hidden="true"
                      />
                      <span>
                        ورود اپراتور کلینیک با نام کاربری{' '}
                        <span dir="ltr" className="font-bold">
                          {defaultOperatorUsername}
                        </span>{' '}
                        و گذرواژه تنظیم‌شده در محیط سرور فعال است.
                      </span>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence initial={false}>
                {errorMsg && (
                  <motion.div
                    key="auth-error-alert"
                    initial={{ opacity: 0, height: 0, y: -6 }}
                    animate={{ opacity: 1, height: 'auto', y: 0 }}
                    exit={{ opacity: 0, height: 0, y: -6 }}
                    transition={{ duration: 0.2, ease: TRANSITION_EASE }}
                    className="overflow-hidden"
                  >
                    <div
                      role="alert"
                      className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
                    >
                      {errorMsg}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence mode="wait" custom={portalDirection} initial={false}>
                <motion.form
                  key={rolePortal}
                  custom={portalDirection}
                  variants={portalSlideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  onSubmit={handleSubmit}
                  className="mt-5 space-y-4"
                >
                  <AnimatePresence initial={false}>
                    {(activeMode === 'patient_register' ||
                      activeMode === 'operator_bootstrap') && (
                      <motion.div
                        key="field-fullname"
                        initial={{ opacity: 0, height: 0, y: -6 }}
                        animate={{ opacity: 1, height: 'auto', y: 0 }}
                        exit={{ opacity: 0, height: 0, y: -6 }}
                        transition={{ duration: 0.24, ease: TRANSITION_EASE }}
                        className="overflow-hidden"
                      >
                        <div className="p-0.5">
                          <label
                            htmlFor="auth-fullname"
                            className="block text-xs font-semibold text-slate-800"
                          >
                            نام و نام خانوادگی
                          </label>
                          <div className="mt-1.5">
                            <Input
                              id="auth-fullname"
                              type="text"
                              required
                              value={fullName}
                              onValueChange={setFullName}
                              icon={<User className="h-4 w-4" aria-hidden="true" />}
                              placeholder={
                                activeMode === 'operator_bootstrap'
                                  ? 'مثلاً: سارا محمدی (منشی کلینیک)'
                                  : 'مثلاً: مریم رضایی'
                              }
                            />
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div className="p-0.5">
                    <label
                      htmlFor="auth-username"
                      className="block text-xs font-semibold text-slate-800"
                    >
                      نام کاربری (انگلیسی)
                    </label>
                    <div className="mt-1.5" dir="ltr">
                      <Input
                        id="auth-username"
                        type="text"
                        required
                        value={username}
                        onValueChange={setUsername}
                        icon={<User className="h-4 w-4" aria-hidden="true" />}
                        placeholder={
                          rolePortal === 'operator'
                            ? defaultOperatorUsername
                            : 'maryam.rezaei'
                        }
                      />
                    </div>
                  </div>

                  <AnimatePresence initial={false}>
                    {activeMode === 'patient_register' && (
                      <motion.div
                        key="field-phone"
                        initial={{ opacity: 0, height: 0, y: -6 }}
                        animate={{ opacity: 1, height: 'auto', y: 0 }}
                        exit={{ opacity: 0, height: 0, y: -6 }}
                        transition={{ duration: 0.24, ease: TRANSITION_EASE }}
                        className="overflow-hidden"
                      >
                        <div className="p-0.5">
                          <label
                            htmlFor="auth-phone"
                            className="block text-xs font-semibold text-slate-800"
                          >
                            شماره موبایل (اختیاری)
                          </label>
                          <div className="mt-1.5" dir="ltr">
                            <Input
                              id="auth-phone"
                              type="tel"
                              value={phone}
                              onValueChange={setPhone}
                              icon={<Phone className="h-4 w-4" aria-hidden="true" />}
                              placeholder="09123456789"
                            />
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div className="p-0.5">
                    <label
                      htmlFor="auth-password"
                      className="block text-xs font-semibold text-slate-800"
                    >
                      {activeMode === 'operator_login' && authStatus.operatorEnvActive
                        ? 'رمز عبور یا گذرواژه اپراتور'
                        : 'رمز عبور'}
                    </label>
                    <div className="mt-1.5" dir="ltr">
                      <Input
                        id="auth-password"
                        type="password"
                        required
                        value={password}
                        onValueChange={setPassword}
                        icon={<KeyRound className="h-4 w-4" aria-hidden="true" />}
                        placeholder={
                          activeMode === 'operator_bootstrap'
                            ? 'حداقل ۸ کاراکتر'
                            : 'حداقل ۶ کاراکتر'
                        }
                      />
                    </div>
                  </div>

                  <div className="pt-2">
                    <Button
                      type="submit"
                      variant="filled"
                      disabled={submitting}
                      icon={
                        submitting ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        )
                      }
                      className="w-full justify-center"
                    >
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.span
                          key={submitting ? 'submitting' : activeMode}
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.16, ease: TRANSITION_EASE }}
                        >
                          {submitting
                            ? 'لطفاً صبر کنید...'
                            : activeMode === 'operator_bootstrap'
                              ? 'ایجاد حساب اپراتور و ورود'
                              : activeMode === 'patient_register'
                                ? 'ثبت‌نام و ورود'
                                : activeMode === 'operator_login'
                                  ? 'ورود اپراتور کلینیک'
                                  : 'ورود به حساب کاربری'}
                        </motion.span>
                      </AnimatePresence>
                    </Button>
                  </div>
                </motion.form>
              </AnimatePresence>
            </div>

            {/* Discreet Staff/Patient Switch Footer */}
            <div className="mt-6 flex items-center justify-end border-t border-slate-900/10 pt-4">
              <AnimatePresence mode="wait" initial={false}>
                {rolePortal === 'patient' ? (
                  <motion.button
                    key="switch-to-operator"
                    type="button"
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 8 }}
                    transition={{ duration: 0.18, ease: TRANSITION_EASE }}
                    onClick={() => switchPortal('operator')}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 transition-colors hover:text-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>ورود پرسنل و اپراتور کلینیک</span>
                  </motion.button>
                ) : (
                  <motion.button
                    key="switch-to-patient"
                    type="button"
                    initial={{ opacity: 0, x: 8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -8 }}
                    transition={{ duration: 0.18, ease: TRANSITION_EASE }}
                    onClick={() => switchPortal('patient')}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-teal-800 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>بازگشت به صفحه ورود بیماران</span>
                  </motion.button>
                )}
              </AnimatePresence>
            </div>
          </GlassCard>
        </div>
      </div>
    </MotionConfig>
  );
}
