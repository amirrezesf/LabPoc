import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { SystemLogEntry, SystemLogLevel, SystemLogSource } from '../src/types/lab.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const LOGS_FILE = path.join(DATA_DIR, 'system-logs.jsonl');
const MAX_LOG_BYTES = 2 * 1024 * 1024;
const KEEP_TAIL_LINES = 1000;

const SAFE_KEY_NAMES = new Set([
  'apikeyenvvar',
  'azuredockeyenvvar',
  'googlevisionkeyenvvar',
  'localocrkeyenvvar',
  'apikeyconfigured',
  'haskey',
  'hasapikey',
  'hasenvkey',
  'customenvconfigured',
  'azurekeyconfigured',
  'googlevisionkeyconfigured',
  'localocrkeyconfigured',
  'operatorenvconfigured',
  'envvarname',
  'envvar',
  'maxtokens',
  'max_tokens',
  'prompttokens',
  'prompt_tokens',
  'completiontokens',
  'completion_tokens',
  'totaltokens',
  'total_tokens',
  'reasoningtokens',
  'reasoning_tokens',
]);

const SENSITIVE_KEY_SUBSTRINGS = [
  'authorization',
  'apikey',
  'api_key',
  'secret',
  'password',
  'passcode',
  'token',
  'cookie',
  'ocp-apim-subscription-key',
  'x-goog-api-key',
];

const BEARER_RE = /(Bearer\s+)[^\s"']+/gi;
const SK_KEY_RE = /\b(sk-[A-Za-z0-9_-]{8,})\b/g;

function ensureLogsDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function sanitizeString(val: string, maxLen = 4000): string {
  const redacted = val
    .replace(BEARER_RE, '$1[REDACTED]')
    .replace(SK_KEY_RE, 'sk-[REDACTED]');
  return redacted.length > maxLen
    ? `${redacted.slice(0, maxLen)}… [truncated]`
    : redacted;
}

function sanitizeValue(val: unknown, keyHint = '', depth = 0): unknown {
  if (depth > 5) return '[nested]';
  const normalizedKey = keyHint.trim().toLowerCase();
  if (normalizedKey && !SAFE_KEY_NAMES.has(normalizedKey)) {
    if (SENSITIVE_KEY_SUBSTRINGS.some((s) => normalizedKey.includes(s))) {
      return '[REDACTED]';
    }
  }
  if (val === null || val === undefined) return val ?? null;
  if (typeof val === 'boolean' || typeof val === 'number') return val;
  if (typeof val === 'string') return sanitizeString(val);
  if (val instanceof Error) {
    return {
      name: val.name,
      message: sanitizeString(val.message),
    };
  }
  if (Array.isArray(val)) {
    return val.slice(0, 40).map((item) => sanitizeValue(item, '', depth + 1));
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>).slice(0, 50)) {
      out[k] = sanitizeValue(v, k, depth + 1);
    }
    return out;
  }
  return sanitizeString(String(val));
}

function trimLogFileIfNeeded(): void {
  try {
    if (!fs.existsSync(LOGS_FILE)) return;
    const stat = fs.statSync(LOGS_FILE);
    if (stat.size <= MAX_LOG_BYTES) return;
    const lines = fs.readFileSync(LOGS_FILE, 'utf-8').split(/\r?\n/).filter(Boolean);
    if (lines.length <= KEEP_TAIL_LINES) return;
    const tail = `${lines.slice(-KEEP_TAIL_LINES).join('\n')}\n`;
    const tmpFile = `${LOGS_FILE}.tmp`;
    fs.writeFileSync(tmpFile, tail, 'utf-8');
    fs.renameSync(tmpFile, LOGS_FILE);
  } catch {
    // Ignore rotation errors
  }
}

export function recordSystemLog(input: {
  level?: SystemLogLevel;
  source?: SystemLogSource;
  message: string;
  jobId?: string | null;
  userId?: string | null;
  username?: string | null;
  method?: string | null;
  path?: string | null;
  statusCode?: number | null;
  durationMs?: number | null;
  details?: Record<string, unknown> | null;
  traceback?: string | null;
}): SystemLogEntry {
  const entry: SystemLogEntry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    level: input.level || 'info',
    source: input.source || 'system',
    message: sanitizeString(String(input.message || ''), 2000),
    ...(input.jobId ? { jobId: input.jobId } : {}),
    ...(input.userId ? { userId: input.userId } : {}),
    ...(input.username ? { username: input.username } : {}),
    ...(input.method ? { method: input.method.toUpperCase() } : {}),
    ...(input.path ? { path: sanitizeString(input.path, 500) } : {}),
    ...(typeof input.statusCode === 'number' ? { statusCode: input.statusCode } : {}),
    ...(typeof input.durationMs === 'number' ? { durationMs: input.durationMs } : {}),
    ...(input.details
      ? { details: sanitizeValue(input.details) as Record<string, unknown> }
      : {}),
    ...(input.traceback ? { traceback: sanitizeString(input.traceback, 6000) } : {}),
  };

  try {
    ensureLogsDir();
    fs.appendFileSync(LOGS_FILE, `${JSON.stringify(entry)}\n`, 'utf-8');
    trimLogFileIfNeeded();
  } catch {
    // Never crash caller on logging I/O error
  }

  return entry;
}

export function querySystemLogs(filters: {
  level?: string;
  source?: string;
  search?: string;
  jobId?: string;
  limit?: number;
}): { logs: SystemLogEntry[]; total: number } {
  if (!fs.existsSync(LOGS_FILE)) {
    return { logs: [], total: 0 };
  }

  let rawLines: string[] = [];
  try {
    rawLines = fs.readFileSync(LOGS_FILE, 'utf-8').split(/\r?\n/);
  } catch {
    return { logs: [], total: 0 };
  }

  const levelFilter = (filters.level || '').trim().toLowerCase();
  const sourceFilter = (filters.source || '').trim().toLowerCase();
  const searchFilter = (filters.search || '').trim().toLowerCase();
  const jobFilter = (filters.jobId || '').trim().toLowerCase();
  const safeLimit = Math.max(1, Math.min(1000, filters.limit || 250));

  const matches: SystemLogEntry[] = [];
  for (let i = rawLines.length - 1; i >= 0; i--) {
    const line = rawLines[i].trim();
    if (!line) continue;
    try {
      const item = JSON.parse(line) as SystemLogEntry;
      if (!item || typeof item !== 'object') continue;
      if (levelFilter && levelFilter !== 'all' && item.level !== levelFilter) {
        continue;
      }
      if (sourceFilter && sourceFilter !== 'all' && item.source !== sourceFilter) {
        continue;
      }
      if (jobFilter && !(item.jobId || '').toLowerCase().includes(jobFilter)) {
        continue;
      }
      if (searchFilter && !line.toLowerCase().includes(searchFilter)) {
        continue;
      }
      matches.push(item);
    } catch {
      // Skip malformed line
    }
  }

  return {
    logs: matches.slice(0, safeLimit),
    total: matches.length,
  };
}

export function clearSystemLogs(actorUsername?: string | null): void {
  try {
    ensureLogsDir();
    fs.writeFileSync(LOGS_FILE, '', 'utf-8');
  } catch {
    // Ignore
  }
  recordSystemLog({
    level: 'info',
    source: 'system',
    username: actorUsername || undefined,
    message: 'تاریخچه لاگ‌های سیستم توسط اپراتور پاکسازی شد.',
  });
}

function inferSourceFromTag(tag: string): SystemLogSource {
  const lower = tag.toLowerCase();
  if (lower.includes('ocr')) return 'ocr';
  if (lower.includes('ai')) return 'llm';
  if (lower.includes('pipeline')) return 'pipeline';
  if (lower.includes('djangoproxy') || lower.includes('proxy')) return 'proxy';
  if (lower.includes('auth')) return 'auth';
  if (lower.includes('ws')) return 'ws';
  if (lower.includes('api') || lower.includes('expresserror')) return 'api';
  return 'system';
}

let consoleCaptureInstalled = false;
let emittingConsoleLog = false;

export function installConsoleLogCapture(): void {
  if (consoleCaptureInstalled) return;
  consoleCaptureInstalled = true;

  const origInfo = console.info.bind(console);
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);

  const capture = (level: SystemLogLevel, args: unknown[]) => {
    if (emittingConsoleLog || args.length === 0) return;
    const first = typeof args[0] === 'string' ? args[0] : '';
    const tagMatch = first.match(/^\[LabPoc:([^\]]+)\]/);
    if (!tagMatch && level !== 'error') {
      return;
    }

    emittingConsoleLog = true;
    try {
      const source = tagMatch ? inferSourceFromTag(tagMatch[1]) : 'system';
      let jobId: string | undefined;
      let statusCode: number | undefined;
      let traceback: string | undefined;
      const extraDetails: Record<string, unknown> = {};
      const msgParts: string[] = [];

      args.forEach((arg, idx) => {
        if (typeof arg === 'string') {
          msgParts.push(arg);
        } else if (arg instanceof Error) {
          if (idx > 0) msgParts.push(arg.message);
          if (arg.stack && !traceback) traceback = arg.stack;
        } else if (arg && typeof arg === 'object') {
          const obj = arg as Record<string, unknown>;
          if (typeof obj.jobId === 'string' && !jobId) jobId = obj.jobId;
          if (typeof obj.status === 'number' && !statusCode) statusCode = obj.status;
          if (typeof obj.statusCode === 'number' && !statusCode) statusCode = obj.statusCode;
          Object.assign(extraDetails, obj);
        } else if (arg !== undefined) {
          msgParts.push(String(arg));
        }
      });

      const message = msgParts.join(' ').trim() || first || 'System event';
      if (message.includes('/api/logs/') && level !== 'error') return;

      recordSystemLog({
        level,
        source,
        message,
        jobId,
        statusCode,
        details: Object.keys(extraDetails).length > 0 ? extraDetails : undefined,
        traceback,
      });
    } finally {
      emittingConsoleLog = false;
    }
  };

  console.info = (...args: unknown[]) => {
    capture('info', args);
    origInfo(...args);
  };
  console.warn = (...args: unknown[]) => {
    capture('warn', args);
    origWarn(...args);
  };
  console.error = (...args: unknown[]) => {
    capture('error', args);
    origError(...args);
  };
}
