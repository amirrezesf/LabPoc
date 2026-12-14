import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  AuthStatusResponse,
  BillingPlanId,
  BillingPlanOption,
  JobBillingMode,
  PaymentRecord,
  UserPublic,
  UserRole,
} from '../src/types/lab.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const PAYMENTS_FILE = path.join(DATA_DIR, 'payments.json');

// Runtime-only fallback signing key when SESSION_SECRET env var is not configured
const RUNTIME_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
export const ACCESS_TOKEN_TTL_SECONDS = 24 * 60 * 60; // 24 hours
export const REFRESH_TOKEN_TTL_SECONDS = 5 * 24 * 60 * 60; // 5 days
const ACCESS_TOKEN_TTL_MS = ACCESS_TOKEN_TTL_SECONDS * 1000;
const REFRESH_TOKEN_TTL_MS = REFRESH_TOKEN_TTL_SECONDS * 1000;

export interface StoredUserRecord {
  id: string;
  username: string;
  fullName: string;
  phone?: string;
  role: UserRole;
  passwordSalt: string;
  passwordHash: string;
  isPrimaryOperator?: boolean;
  activePlan: BillingPlanId;
  analysisCredits: number;
  unlimitedUntil: string | null;
  createdAt: string;
}

export const BILLING_PLANS: readonly BillingPlanOption[] = [
  {
    id: 'pay_per_test',
    titleFa: 'تحلیل تک‌آزمایش',
    subtitleFa: 'پرداخت موردی برای هر برگه آزمایش',
    priceToman: 89_000,
    creditsAdded: 1,
    durationDays: null,
    unlimited: false,
    featuresFa: [
      '۱ اعتبار تحلیل کامل آزمایش (چند صفحه‌ای)',
      'استخراج هوشمند متن (OCR) و بازبینی قبل از تحلیل',
      'گزارش کامل فارسی و خروجی PDF قابل چاپ',
    ],
  },
  {
    id: 'pack_5',
    titleFa: 'بسته ۵ آزمایش',
    subtitleFa: 'مناسب پایش دوره‌ای و آزمایش‌های خانواده',
    priceToman: 290_000,
    creditsAdded: 5,
    durationDays: 90,
    unlimited: false,
    recommended: true,
    featuresFa: [
      '۵ اعتبار تحلیل کامل آزمایش (۵۸,۰۰۰ تومان برای هر آزمایش)',
      'پشتیبانی از غربالگری بارداری، تریزومی و چکاپ کامل',
      'اعتبار استفاده به مدت ۹۰ روز بدون محدودیت صفحه',
    ],
  },
  {
    id: 'monthly_unlimited',
    titleFa: 'اشتراک ماهانه نامحدود',
    subtitleFa: 'تحلیل بدون محدودیت برای ۳۰ روز',
    priceToman: 490_000,
    creditsAdded: 0,
    durationDays: 30,
    unlimited: true,
    featuresFa: [
      'ثبت و تحلیل نامحدود آزمایش‌ها به مدت ۳۰ روز',
      'اولویت صف پردازش هوشمند OCR و هوش مصنوعی',
      'دسترسی کامل به بایگانی و مقایسه آزمایش‌ها',
    ],
  },
] as const;

function ensureAuthFiles(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(USERS_FILE)) {
    fs.writeFileSync(USERS_FILE, JSON.stringify([], null, 2), 'utf-8');
  }
  if (!fs.existsSync(PAYMENTS_FILE)) {
    fs.writeFileSync(PAYMENTS_FILE, JSON.stringify([], null, 2), 'utf-8');
  }
}

let usersCache: StoredUserRecord[] | null = null;
let paymentsCache: PaymentRecord[] | null = null;

function readUsers(): StoredUserRecord[] {
  if (usersCache !== null) return usersCache;
  ensureAuthFiles();
  try {
    const raw = fs.readFileSync(USERS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    usersCache = Array.isArray(parsed) ? parsed : [];
  } catch {
    usersCache = [];
  }
  return usersCache;
}

function persistUsers(users: StoredUserRecord[]): void {
  ensureAuthFiles();
  const tmpFile = `${USERS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(users, null, 2), 'utf-8');
  fs.renameSync(tmpFile, USERS_FILE);
}

function readPayments(): PaymentRecord[] {
  if (paymentsCache !== null) return paymentsCache;
  ensureAuthFiles();
  try {
    const raw = fs.readFileSync(PAYMENTS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    paymentsCache = Array.isArray(parsed) ? parsed : [];
  } catch {
    paymentsCache = [];
  }
  return paymentsCache;
}

function persistPayments(payments: PaymentRecord[]): void {
  ensureAuthFiles();
  const tmpFile = `${PAYMENTS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(payments, null, 2), 'utf-8');
  fs.renameSync(tmpFile, PAYMENTS_FILE);
}

function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

function hashPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyScryptPassword(
  password: string,
  salt: string,
  expectedHashHex: string
): boolean {
  if (!salt || !expectedHashHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function timingSafeStringMatch(candidate: string, target: string): boolean {
  const a = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const b = crypto.createHash('sha256').update(target, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function getSigningSecret(): string {
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  return envSecret || RUNTIME_SESSION_SECRET;
}

function getEnvOperatorUsername(): string {
  return (process.env.OPERATOR_USERNAME || '').trim().toLowerCase() || 'root';
}

function getEnvOperatorPasscode(): string {
  return (process.env.OPERATOR_PASSCODE || '').trim();
}

export function hasActiveUnlimitedPlan(user: StoredUserRecord): boolean {
  if (!user.unlimitedUntil) return false;
  const expiry = new Date(user.unlimitedUntil).getTime();
  return Number.isFinite(expiry) && expiry > Date.now();
}

export function toPublicUser(user: StoredUserRecord): UserPublic {
  const unlimitedActive = hasActiveUnlimitedPlan(user);
  const billingExempt = user.role === 'operator';
  const canAnalyze =
    billingExempt || unlimitedActive || user.analysisCredits > 0;

  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    ...(user.phone ? { phone: user.phone } : {}),
    role: user.role,
    billingExempt,
    activePlan: user.activePlan,
    analysisCredits: billingExempt ? 0 : user.analysisCredits,
    unlimitedUntil: unlimitedActive ? user.unlimitedUntil : null,
    hasActiveUnlimited: unlimitedActive,
    canAnalyze,
    createdAt: user.createdAt,
  };
}

export function getAuthStatus(): AuthStatusResponse {
  const envPasscode = getEnvOperatorPasscode();
  const operatorEnvActive = envPasscode.length > 0;
  const hasStoredOperator = readUsers().some((u) => u.role === 'operator');
  return {
    operatorConfigured: operatorEnvActive || hasStoredOperator,
    operatorEnvActive,
    needsOperatorBootstrap: !operatorEnvActive && !hasStoredOperator,
    defaultOperatorUsername: getEnvOperatorUsername(),
  };
}

export function getUserById(userId: string): StoredUserRecord | undefined {
  return readUsers().find((u) => u.id === userId);
}

export function listUsersForOperator(): UserPublic[] {
  return [...readUsers()]
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    )
    .map(toPublicUser);
}

function signJwtToken(
  user: StoredUserRecord,
  tokenUse: 'access' | 'refresh',
  ttlMs: number
): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
    'utf8'
  ).toString('base64url');
  const now = Date.now();
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      role: user.role,
      tokenUse,
      ...(tokenUse === 'refresh' ? { jti: crypto.randomUUID() } : {}),
      iat: now,
      exp: now + ttlMs,
    }),
    'utf8'
  ).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(signingInput, 'utf8')
    .digest('base64url');
  return `${signingInput}.${signature}`;
}

export function createAuthToken(user: StoredUserRecord): string {
  return signJwtToken(user, 'access', ACCESS_TOKEN_TTL_MS);
}

export function createRefreshToken(user: StoredUserRecord): string {
  return signJwtToken(user, 'refresh', REFRESH_TOKEN_TTL_MS);
}

export function verifyAuthToken(
  token: string,
  expectedUse: 'access' | 'refresh' = 'access'
): StoredUserRecord | null {
  const trimmed = token.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  if (!header || !payload || !signature) return null;

  const signingInput = `${header}.${payload}`;
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(signingInput, 'utf8')
    .digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as {
      sub?: string;
      role?: UserRole;
      tokenUse?: 'access' | 'refresh';
      exp?: number;
    };
    if (
      !parsed.sub ||
      parsed.tokenUse !== expectedUse ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    const user = getUserById(parsed.sub);
    if (!user || user.role !== parsed.role) return null;
    return user;
  } catch {
    return null;
  }
}

export function verifyRefreshToken(token: string): StoredUserRecord | null {
  return verifyAuthToken(token, 'refresh');
}

export function bootstrapOperator(input: {
  username: string;
  fullName: string;
  password: string;
}): { ok: true; user: StoredUserRecord } | { ok: false; status: number; error: string } {
  const status = getAuthStatus();
  if (!status.needsOperatorBootstrap) {
    return {
      ok: false,
      status: 403,
      error: 'حساب اپراتور قبلاً راه‌اندازی شده است.',
    };
  }

  const username = normalizeUsername(input.username || getEnvOperatorUsername());
  const fullName = input.fullName.trim();
  const password = input.password;

  if (username.length < 3 || !/^[a-z0-9._-]+$/.test(username)) {
    return {
      ok: false,
      status: 400,
      error: 'نام کاربری اپراتور باید حداقل ۳ کاراکتر انگلیسی، عدد یا . _ - باشد.',
    };
  }
  if (!fullName || fullName.length < 2) {
    return {
      ok: false,
      status: 400,
      error: 'نام و نام خانوادگی اپراتور را وارد کنید.',
    };
  }
  if (!password || password.length < 8) {
    return {
      ok: false,
      status: 400,
      error: 'رمز عبور اپراتور باید حداقل ۸ کاراکتر باشد.',
    };
  }

  const users = readUsers();
  if (users.some((u) => u.username === username)) {
    return {
      ok: false,
      status: 409,
      error: 'این نام کاربری قبلاً ثبت شده است.',
    };
  }

  const { salt, hash } = hashPassword(password);
  const created: StoredUserRecord = {
    id: crypto.randomUUID(),
    username,
    fullName,
    role: 'operator',
    passwordSalt: salt,
    passwordHash: hash,
    isPrimaryOperator: true,
    activePlan: 'none',
    analysisCredits: 0,
    unlimitedUntil: null,
    createdAt: new Date().toISOString(),
  };

  users.unshift(created);
  persistUsers(users);
  return { ok: true, user: created };
}

export function registerPatient(input: {
  username: string;
  fullName: string;
  phone?: string;
  password: string;
}): { ok: true; user: StoredUserRecord } | { ok: false; status: number; error: string } {
  const username = normalizeUsername(input.username);
  const fullName = input.fullName.trim();
  const phone = (input.phone || '').trim();
  const password = input.password;

  if (username.length < 3 || !/^[a-z0-9._-]+$/.test(username)) {
    return {
      ok: false,
      status: 400,
      error: 'نام کاربری باید حداقل ۳ کاراکتر انگلیسی (حروف، اعداد، . _ -) باشد.',
    };
  }
  if (!fullName || fullName.length < 2) {
    return {
      ok: false,
      status: 400,
      error: 'نام و نام خانوادگی خود را وارد کنید.',
    };
  }
  if (!password || password.length < 6) {
    return {
      ok: false,
      status: 400,
      error: 'رمز عبور باید حداقل ۶ کاراکتر باشد.',
    };
  }

  const users = readUsers();
  if (users.some((u) => u.username === username)) {
    return {
      ok: false,
      status: 409,
      error: 'این نام کاربری قبلاً ثبت شده است.',
    };
  }

  const { salt, hash } = hashPassword(password);
  const created: StoredUserRecord = {
    id: crypto.randomUUID(),
    username,
    fullName,
    ...(phone ? { phone } : {}),
    role: 'patient', // Always enforced server-side for public registration
    passwordSalt: salt,
    passwordHash: hash,
    activePlan: 'none',
    analysisCredits: 0,
    unlimitedUntil: null,
    createdAt: new Date().toISOString(),
  };

  users.unshift(created);
  persistUsers(users);
  return { ok: true, user: created };
}

export function loginUser(input: {
  username: string;
  password: string;
  expectedRole?: UserRole;
}): { ok: true; user: StoredUserRecord } | { ok: false; status: number; error: string } {
  const username = normalizeUsername(input.username);
  const password = input.password || '';
  const envPasscode = getEnvOperatorPasscode();
  const envOperatorUsername = getEnvOperatorUsername();
  const users = readUsers();

  if (!username || !password) {
    return {
      ok: false,
      status: 400,
      error: 'نام کاربری و رمز عبور الزامی است.',
    };
  }

  const existing = users.find((u) => u.username === username);

  // When OPERATOR_PASSCODE env var is set, strictly verify operator login against it
  const isOperatorLogin =
    input.expectedRole === 'operator' || existing?.role === 'operator';
  if (envPasscode && isOperatorLogin) {
    if (existing && existing.role !== 'operator') {
      return {
        ok: false,
        status: 401,
        error: 'نام کاربری یا رمز عبور نادرست است.',
      };
    }

    // Primary env-controlled operator or matching OPERATOR_PASSCODE
    const matchesEnv = timingSafeStringMatch(password, envPasscode);
    if (
      existing &&
      !existing.isPrimaryOperator &&
      existing.username !== envOperatorUsername &&
      existing.username !== 'operator'
    ) {
      // Secondary operator created inside app: allow either their password or env passcode
      const matchesOwn = verifyScryptPassword(
        password,
        existing.passwordSalt,
        existing.passwordHash
      );
      if (!matchesOwn && !matchesEnv) {
        return {
          ok: false,
          status: 401,
          error: 'نام کاربری یا رمز عبور اپراتور نادرست است.',
        };
      }
      return { ok: true, user: existing };
    }

    if (!matchesEnv) {
      return {
        ok: false,
        status: 401,
        error: 'رمز عبور اپراتور کلینیک نادرست است.',
      };
    }

    if (existing) {
      return { ok: true, user: existing };
    }

    // Auto-create the primary operator record when OPERATOR_PASSCODE matches on first login
    const { salt, hash } = hashPassword(crypto.randomBytes(24).toString('hex'));
    const created: StoredUserRecord = {
      id: crypto.randomUUID(),
      username,
      fullName:
        username === envOperatorUsername || username === 'operator'
          ? 'اپراتور کلینیک'
          : username,
      role: 'operator',
      passwordSalt: salt,
      passwordHash: hash,
      isPrimaryOperator: true,
      activePlan: 'none',
      analysisCredits: 0,
      unlimitedUntil: null,
      createdAt: new Date().toISOString(),
    };
    users.unshift(created);
    persistUsers(users);
    return { ok: true, user: created };
  }

  if (!existing) {
    return {
      ok: false,
      status: 401,
      error: 'نام کاربری یا رمز عبور نادرست است.',
    };
  }

  if (input.expectedRole && existing.role !== input.expectedRole) {
    return {
      ok: false,
      status: 401,
      error:
        input.expectedRole === 'operator'
          ? 'این حساب کاربری متعلق به بیمار است. لطفاً از تب ورود بیمار استفاده کنید.'
          : 'این حساب متعلق به اپراتور کلینیک است. لطفاً از تب ورود اپراتور استفاده کنید.',
    };
  }

  const valid = verifyScryptPassword(
    password,
    existing.passwordSalt,
    existing.passwordHash
  );
  if (!valid) {
    return {
      ok: false,
      status: 401,
      error: 'نام کاربری یا رمز عبور نادرست است.',
    };
  }

  return { ok: true, user: existing };
}

export function createUserByOperator(input: {
  username: string;
  fullName: string;
  phone?: string;
  password: string;
  role: UserRole;
  initialCredits?: number;
}): { ok: true; user: StoredUserRecord } | { ok: false; status: number; error: string } {
  const username = normalizeUsername(input.username);
  const fullName = input.fullName.trim();
  const phone = (input.phone || '').trim();
  const password = input.password;
  const role: UserRole = input.role === 'operator' ? 'operator' : 'patient';

  if (username.length < 3 || !/^[a-z0-9._-]+$/.test(username)) {
    return {
      ok: false,
      status: 400,
      error: 'نام کاربری باید حداقل ۳ کاراکتر انگلیسی، عدد یا . _ - باشد.',
    };
  }
  if (!fullName || fullName.length < 2) {
    return {
      ok: false,
      status: 400,
      error: 'نام و نام خانوادگی الزامی است.',
    };
  }
  if (!password || password.length < 6) {
    return {
      ok: false,
      status: 400,
      error: 'رمز عبور باید حداقل ۶ کاراکتر باشد.',
    };
  }

  const users = readUsers();
  if (users.some((u) => u.username === username)) {
    return {
      ok: false,
      status: 409,
      error: 'این نام کاربری قبلاً ثبت شده است.',
    };
  }

  const credits =
    role === 'patient' && typeof input.initialCredits === 'number' && input.initialCredits > 0
      ? Math.min(100, Math.floor(input.initialCredits))
      : 0;

  const { salt, hash } = hashPassword(password);
  const created: StoredUserRecord = {
    id: crypto.randomUUID(),
    username,
    fullName,
    ...(phone ? { phone } : {}),
    role,
    passwordSalt: salt,
    passwordHash: hash,
    activePlan: credits > 0 ? 'pay_per_test' : 'none',
    analysisCredits: credits,
    unlimitedUntil: null,
    createdAt: new Date().toISOString(),
  };

  users.unshift(created);
  persistUsers(users);
  return { ok: true, user: created };
}

export function getBillingPlanById(
  planId: string
): BillingPlanOption | undefined {
  return BILLING_PLANS.find((p) => p.id === planId);
}

export function purchasePlanForPatient(input: {
  userId: string;
  planId: string;
}):
  | { ok: true; user: StoredUserRecord; payment: PaymentRecord }
  | { ok: false; status: number; error: string } {
  const users = readUsers();
  const idx = users.findIndex((u) => u.id === input.userId);
  if (idx === -1) {
    return { ok: false, status: 404, error: 'حساب کاربری یافت نشد.' };
  }

  const user = users[idx];
  if (user.role === 'operator') {
    return {
      ok: false,
      status: 400,
      error: 'حساب اپراتور کلینیک رایگان است و نیازی به خرید اشتراک ندارد.',
    };
  }

  const plan = getBillingPlanById(input.planId);
  if (!plan) {
    return {
      ok: false,
      status: 400,
      error: 'طرح انتخاب‌شده معتبر نیست.',
    };
  }

  const now = new Date();
  let nextUnlimitedUntil = user.unlimitedUntil;
  let nextCredits = user.analysisCredits;

  if (plan.unlimited && plan.durationDays) {
    const baseTime = hasActiveUnlimitedPlan(user)
      ? new Date(user.unlimitedUntil!).getTime()
      : now.getTime();
    nextUnlimitedUntil = new Date(
      baseTime + plan.durationDays * 24 * 60 * 60 * 1000
    ).toISOString();
  } else {
    nextCredits += plan.creditsAdded;
  }

  const updatedUser: StoredUserRecord = {
    ...user,
    activePlan: plan.id,
    analysisCredits: nextCredits,
    unlimitedUntil: nextUnlimitedUntil,
  };
  users[idx] = updatedUser;
  persistUsers(users);

  const payment: PaymentRecord = {
    id: crypto.randomUUID(),
    userId: user.id,
    userName: user.fullName,
    planId: plan.id,
    planTitleFa: plan.titleFa,
    amountToman: plan.priceToman,
    creditsGranted: plan.creditsAdded,
    paymentMethod: 'online_gateway',
    referenceCode: `LP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    createdAt: now.toISOString(),
  };
  const payments = readPayments();
  payments.unshift(payment);
  persistPayments(payments);

  return { ok: true, user: updatedUser, payment };
}

export function grantPatientCreditsByOperator(input: {
  targetUserId: string;
  planId: string;
}):
  | { ok: true; user: StoredUserRecord; payment: PaymentRecord }
  | { ok: false; status: number; error: string } {
  const users = readUsers();
  const idx = users.findIndex((u) => u.id === input.targetUserId);
  if (idx === -1) {
    return { ok: false, status: 404, error: 'بیمار مورد نظر یافت نشد.' };
  }

  const target = users[idx];
  if (target.role !== 'patient') {
    return {
      ok: false,
      status: 400,
      error: 'حساب‌های اپراتور بدون نیاز به اعتبار هستند.',
    };
  }

  const plan = getBillingPlanById(input.planId);
  if (!plan) {
    return { ok: false, status: 400, error: 'بسته انتخاب‌شده معتبر نیست.' };
  }

  const now = new Date();
  let nextUnlimitedUntil = target.unlimitedUntil;
  let nextCredits = target.analysisCredits;

  if (plan.unlimited && plan.durationDays) {
    const baseTime = hasActiveUnlimitedPlan(target)
      ? new Date(target.unlimitedUntil!).getTime()
      : now.getTime();
    nextUnlimitedUntil = new Date(
      baseTime + plan.durationDays * 24 * 60 * 60 * 1000
    ).toISOString();
  } else {
    nextCredits += plan.creditsAdded;
  }

  const updated: StoredUserRecord = {
    ...target,
    activePlan: plan.id,
    analysisCredits: nextCredits,
    unlimitedUntil: nextUnlimitedUntil,
  };
  users[idx] = updated;
  persistUsers(users);

  const payment: PaymentRecord = {
    id: crypto.randomUUID(),
    userId: target.id,
    userName: target.fullName,
    planId: plan.id,
    planTitleFa: `${plan.titleFa} (تایید پذیرش کلینیک)`,
    amountToman: plan.priceToman,
    creditsGranted: plan.creditsAdded,
    paymentMethod: 'clinic_counter',
    referenceCode: `CL-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    createdAt: now.toISOString(),
  };
  const payments = readPayments();
  payments.unshift(payment);
  persistPayments(payments);

  return { ok: true, user: updated, payment };
}

export function listPaymentsForUser(user: StoredUserRecord): PaymentRecord[] {
  const all = [...readPayments()].sort(
    (a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  if (user.role === 'operator') {
    return all;
  }
  return all.filter((p) => p.userId === user.id);
}

export function consumeAnalysisEntitlement(userId: string):
  | {
      ok: true;
      billingMode: JobBillingMode;
      paymentAmountToman: number;
      user: StoredUserRecord;
    }
  | { ok: false; error: string } {
  const users = readUsers();
  const idx = users.findIndex((u) => u.id === userId);
  if (idx === -1) {
    return { ok: false, error: 'حساب کاربری معتبر نیست.' };
  }

  const user = users[idx];
  if (user.role === 'operator') {
    return {
      ok: true,
      billingMode: 'operator_exempt',
      paymentAmountToman: 0,
      user,
    };
  }

  if (hasActiveUnlimitedPlan(user)) {
    return {
      ok: true,
      billingMode: 'monthly_unlimited',
      paymentAmountToman: 0,
      user,
    };
  }

  if (user.analysisCredits >= 1) {
    const mode: JobBillingMode =
      user.activePlan === 'pack_5' ? 'pack_5' : 'pay_per_test';
    const updated: StoredUserRecord = {
      ...user,
      analysisCredits: user.analysisCredits - 1,
    };
    users[idx] = updated;
    persistUsers(users);
    return {
      ok: true,
      billingMode: mode,
      paymentAmountToman: 0,
      user: updated,
    };
  }

  return {
    ok: false,
    error:
      'برای ثبت و تحلیل آزمایش جدید، ابتدا باید یکی از طرح‌های تحلیل یا هزینه تک‌آزمایش را پرداخت کنید.',
  };
}
