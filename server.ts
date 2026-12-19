import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import http from 'http';
import https from 'https';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  BILLING_PLANS,
  bootstrapOperator,
  consumeAnalysisEntitlement,
  createAuthToken,
  createRefreshToken,
  createUserByOperator,
  getAuthStatus,
  getUserById,
  grantPatientCreditsByOperator,
  listPaymentsForUser,
  listUsersForOperator,
  loginUser,
  purchasePlanForPatient,
  registerPatient,
  REFRESH_TOKEN_TTL_SECONDS,
  toPublicUser,
  verifyAuthToken,
  verifyRefreshToken,
  type StoredUserRecord,
} from './server/authStore.ts';
import {
  clearSystemLogs,
  installConsoleLogCapture,
  querySystemLogs,
  recordSystemLog,
} from './server/logStore.ts';
import {
  fetchLocalOcrModelStatus,
  fetchLocalOcrTorchStatus,
  testOcrConnection,
  triggerLocalOcrModelDownload,
  triggerLocalOcrTorchInstall,
} from './server/ocrProviders.ts';
import {
  runAiAnalysisPipeline,
  runAnalysisPipeline,
} from './server/pipeline.ts';
import {
  buildOpenAiEndpoint,
  completeServerSetup,
  DEFAULT_GENERAL_PROMPT,
  DEFAULT_TRISOMY_PROMPT,
  getLlmSettings,
  getServerEnvStatus,
  isSafeServiceHttpUrl,
  resetGeneralPrompt,
  resetTrisomyPrompt,
  updateLlmSettings,
} from './server/settingsStore.ts';
import {
  createJobRecord,
  deleteJobRecord,
  getJob,
  listJobsForUser,
  updateJobRecord,
  UPLOADS_DIR,
  userCanAccessJob,
  userCanAccessUpload,
} from './server/store.ts';
import {
  LAB_CATEGORIES,
  TRISOMY_TEST_TYPES,
  type AnalysisJob,
  type JobBillingMode,
  type JobWsEvent,
  type LlmSettings,
  type PageArtifact,
  type TestCategory,
  type TrisomyTestType,
  type UserRole,
} from './src/types/lab.ts';

const PORT = Number(process.env.PORT) || 3000;
const RESOLVED_UPLOADS_DIR = path.resolve(UPLOADS_DIR);

const ENV_FILES_LOW_TO_HIGH = [
  '.env',
  ...(process.env.NODE_ENV !== 'production' ? ['.env.development'] : []),
  '.env.local',
  ...(process.env.NODE_ENV !== 'production' ? ['.env.development.local'] : []),
];

const parsedEnvCache = new Map<
  string,
  { mtimeMs: number; values: Record<string, string> }
>();

function readParsedEnvFile(filePath: string): Record<string, string> | null {
  try {
    const stat = fs.statSync(filePath);
    const cached = parsedEnvCache.get(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached.values;
    }
    const values = dotenv.parse(fs.readFileSync(filePath, 'utf-8'));
    parsedEnvCache.set(filePath, { mtimeMs: stat.mtimeMs, values });
    return values;
  } catch {
    parsedEnvCache.delete(filePath);
    return null;
  }
}

function loadInitialEnvFiles(): void {
  const cwd = process.cwd();
  const initialShellKeys = new Set(Object.keys(process.env));
  for (const name of ENV_FILES_LOW_TO_HIGH) {
    const parsed = readParsedEnvFile(path.resolve(cwd, name));
    if (!parsed) continue;
    for (const [k, v] of Object.entries(parsed)) {
      if (!initialShellKeys.has(k)) {
        process.env[k] = v;
      }
    }
  }
}

loadInitialEnvFiles();

function readLiveEnvVar(key: string): string {
  const cwd = process.cwd();
  let fromFile: string | undefined;
  for (const name of ENV_FILES_LOW_TO_HIGH) {
    const parsed = readParsedEnvFile(path.resolve(cwd, name));
    if (parsed && Object.prototype.hasOwnProperty.call(parsed, key)) {
      fromFile = parsed[key];
    }
  }
  const raw = fromFile !== undefined ? fromFile : process.env[key] || '';
  return raw.trim().replace(/\/+$/, '');
}

function getDjangoBackendUrl(): string {
  return readLiveEnvVar('DJANGO_BACKEND_URL');
}

function getDjangoWsUrl(): string {
  return readLiveEnvVar('DJANGO_WS_URL');
}

interface AuthenticatedRequest extends express.Request {
  authUser?: StoredUserRecord;
}

interface AuthedSocketEntry {
  ws: WebSocket;
  userId: string;
}

function resolveUpstreamWsBase(backendUrl: string): string {
  const base = getDjangoWsUrl() || backendUrl;
  if (base.startsWith('https://')) {
    return `wss://${base.slice('https://'.length)}`;
  }
  if (base.startsWith('http://')) {
    return `ws://${base.slice('http://'.length)}`;
  }
  return base;
}

function createDynamicDjangoHttpProxy(): express.RequestHandler {
  return (req, res, next) => {
    const targetBase = getDjangoBackendUrl();
    if (!targetBase) {
      next();
      return;
    }

    let targetUrl: URL;
    try {
      targetUrl = new URL(targetBase);
    } catch {
      res.status(500).json({
        error: `مقدار DJANGO_BACKEND_URL نامعتبر است: ${targetBase}`,
      });
      return;
    }

    const transport = targetUrl.protocol === 'https:' ? https : http;
    const upstreamPath = req.originalUrl || req.url;
    const headers: http.OutgoingHttpHeaders = { ...req.headers };
    if (req.headers.host && !headers['x-forwarded-host']) {
      headers['x-forwarded-host'] = req.headers.host;
    }
    if (!headers['x-forwarded-proto']) {
      headers['x-forwarded-proto'] = req.protocol || 'http';
    }
    headers.host = targetUrl.host;
    if (req.socket.remoteAddress) {
      headers['x-forwarded-for'] = req.headers['x-forwarded-for']
        ? `${req.headers['x-forwarded-for']}, ${req.socket.remoteAddress}`
        : req.socket.remoteAddress;
    }

    const proxyReq = transport.request(
      {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
        method: req.method,
        path: upstreamPath,
        headers,
      },
      (proxyRes) => {
        res.status(proxyRes.statusCode || 502);
        const httpsProxy = isHttpsRequest(req);
        for (const [key, value] of Object.entries(proxyRes.headers)) {
          if (value === undefined) continue;
          if (key.toLowerCase() === 'set-cookie' && httpsProxy && Array.isArray(value)) {
            res.setHeader(
              key,
              value.map((cookieStr) =>
                /SameSite=None/i.test(cookieStr) && !/;\s*Partitioned\b/i.test(cookieStr)
                  ? `${cookieStr}; Partitioned`
                  : cookieStr
              )
            );
          } else {
            res.setHeader(key, value);
          }
        }
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('error', (err) => {
      console.error(
        `[LabPoc:DjangoProxy] HTTP error (${targetBase}${upstreamPath}) ->`,
        err.message
      );
      if (!res.headersSent) {
        res.status(502).json({
          error: 'امکان ارتباط با سرور Django وجود ندارد.',
          target: targetBase,
          detail: err.message,
        });
      }
    });

    req.pipe(proxyReq);
  };
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `${Date.now()}-${crypto.randomUUID().slice(0, 8)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 15 * 1024 * 1024, // 15MB per image
    files: 20,
  },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('فقط فایل‌های تصویری (JPG, PNG, WEBP) مجاز هستند.'));
    }
  },
});

function cleanupUploadedFiles(files: Express.Multer.File[]) {
  for (const file of files) {
    const target = path.resolve(UPLOADS_DIR, path.basename(file.filename));
    if (
      target.startsWith(`${RESOLVED_UPLOADS_DIR}${path.sep}`) &&
      fs.existsSync(target)
    ) {
      try {
        fs.unlinkSync(target);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

const ACCESS_COOKIE_NAME = 'labpoc_access';
const REFRESH_COOKIE_NAME = 'labpoc_refresh';

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

function isHttpsRequest(req: http.IncomingMessage | express.Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (forwardedProto === 'https') return true;
  if ('secure' in req && typeof req.secure === 'boolean' && req.secure) return true;
  const sock = req.socket as { encrypted?: boolean } | undefined;
  return Boolean(sock && sock.encrypted);
}

function buildCookieHeader(
  name: string,
  value: string,
  maxAgeSeconds: number,
  isHttps: boolean,
  expired = false
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${expired ? 0 : maxAgeSeconds}`,
    ...(expired ? ['Expires=Thu, 01 Jan 1970 00:00:00 GMT'] : []),
    'HttpOnly',
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function setAuthCookies(
  req: express.Request,
  res: express.Response,
  accessToken: string,
  refreshToken: string
): void {
  const isHttps = isHttpsRequest(req);
  res.setHeader('Set-Cookie', [
    buildCookieHeader(ACCESS_COOKIE_NAME, accessToken, ACCESS_TOKEN_TTL_SECONDS, isHttps),
    buildCookieHeader(REFRESH_COOKIE_NAME, refreshToken, REFRESH_TOKEN_TTL_SECONDS, isHttps),
  ]);
}

function clearAuthCookies(req: express.Request, res: express.Response): void {
  const isHttps = isHttpsRequest(req);
  res.setHeader('Set-Cookie', [
    buildCookieHeader(ACCESS_COOKIE_NAME, '', 0, isHttps, true),
    buildCookieHeader(REFRESH_COOKIE_NAME, '', 0, isHttps, true),
  ]);
}

function verifyCookieCsrf(req: express.Request): boolean {
  const requestedWith = String(req.headers['x-requested-with'] || '').trim();
  if (requestedWith.length > 0) {
    return true;
  }

  const expectedHost = String(
    req.headers['x-forwarded-host'] || req.headers.host || ''
  )
    .split(',')[0]
    .trim()
    .toLowerCase();

  const originOrReferer = String(req.headers.origin || req.headers.referer || '').trim();
  if (!originOrReferer || !expectedHost) {
    return false;
  }

  try {
    const parsedOrigin = new URL(originOrReferer);
    return parsedOrigin.host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function requireAuth(
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction
) {
  const bearerToken = extractBearerToken(req);
  const cookieToken = !bearerToken
    ? parseCookies(req.headers.cookie)[ACCESS_COOKIE_NAME] || null
    : null;
  const token = bearerToken || cookieToken;
  const usedCookie = !bearerToken && Boolean(cookieToken);

  if (!token) {
    res.status(401).json({
      error: 'برای دسترسی به این بخش باید وارد حساب کاربری خود شوید.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }

  if (
    usedCookie &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase()) &&
    !verifyCookieCsrf(req)
  ) {
    res.status(403).json({
      error: 'درخواست نامعتبر است.',
      code: 'CSRF_FAILED',
    });
    return;
  }

  const user = verifyAuthToken(token, 'access');
  if (!user) {
    res.status(401).json({
      error: 'نشست کاربری شما منقضی یا نامعتبر است. لطفاً دوباره وارد شوید.',
      code: 'INVALID_TOKEN',
    });
    return;
  }
  req.authUser = user;
  next();
}

function requireOperator(
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction
) {
  if (!req.authUser) {
    res.status(401).json({ error: 'احراز هویت انجام نشده است.' });
    return;
  }
  if (req.authUser.role !== 'operator') {
    res.status(403).json({
      error: 'این بخش فقط برای اپراتور / منشی کلینیک در دسترس است.',
      code: 'OPERATOR_ONLY',
    });
    return;
  }
  next();
}

async function startServer() {
  installConsoleLogCapture();
  const app = express();
  app.set('trust proxy', 1);
  app.use('/api', createDynamicDjangoHttpProxy());
  app.use(express.json({ limit: '2mb' }));

  app.use('/api', (req: AuthenticatedRequest, res, next) => {
    const started = Date.now();
    const reqPath = req.originalUrl || req.path || '';
    if (reqPath.startsWith('/api/logs/')) {
      next();
      return;
    }

    let capturedBody = '';
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode >= 400 && body && typeof body === 'object') {
        const obj = body as Record<string, unknown>;
        capturedBody = String(
          obj.error || obj.message || obj.detail || JSON.stringify(obj)
        ).slice(0, 500);
      }
      return origJson(body);
    }) as express.Response['json'];

    res.on('finish', () => {
      if (res.statusCode < 400) return;
      if (
        reqPath.startsWith('/api/auth/me') &&
        req.method === 'GET' &&
        res.statusCode === 401
      ) {
        return;
      }
      const level = res.statusCode >= 500 ? 'error' : 'warn';
      const source = reqPath.startsWith('/api/auth/') ? 'auth' : 'api';
      recordSystemLog({
        level,
        source,
        method: req.method,
        path: reqPath,
        statusCode: res.statusCode,
        durationMs: Date.now() - started,
        username: req.authUser?.username,
        message: capturedBody || `HTTP ${res.statusCode} در ${req.method} ${reqPath}`,
        details: capturedBody ? { responseError: capturedBody } : undefined,
      });
    });

    next();
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const roomClients = new Map<string, Set<AuthedSocketEntry>>();
  const queueClients = new Set<AuthedSocketEntry>();

  function broadcastQueueSnapshot() {
    if (queueClients.size === 0) return;
    for (const entry of queueClients) {
      if (entry.ws.readyState !== WebSocket.OPEN) continue;
      const freshUser = getUserById(entry.userId);
      if (!freshUser) continue;
      entry.ws.send(
        JSON.stringify({
          type: 'queue:snapshot',
          jobs: listJobsForUser(freshUser, 1, 50).results,
        })
      );
    }
  }

  function broadcastToJob(jobId: string, event: JobWsEvent) {
    const payload = JSON.stringify(event);
    const clients = roomClients.get(jobId);
    if (clients) {
      for (const entry of clients) {
        if (entry.ws.readyState !== WebSocket.OPEN) continue;
        const freshUser = getUserById(entry.userId);
        if (freshUser && userCanAccessJob(freshUser, event.job)) {
          entry.ws.send(payload);
        }
      }
    }
    for (const entry of queueClients) {
      if (entry.ws.readyState !== WebSocket.OPEN) continue;
      const freshUser = getUserById(entry.userId);
      if (freshUser && userCanAccessJob(freshUser, event.job)) {
        entry.ws.send(payload);
      }
    }
  }

  wss.on(
    'connection',
    (
      ws: WebSocket,
      _req: http.IncomingMessage,
      channel: { kind: 'job'; jobId: string } | { kind: 'queue' }
    ) => {
      let authenticated = false;
      let socketEntry: AuthedSocketEntry | null = null;

      const authTimer = setTimeout(() => {
        if (!authenticated) {
          ws.close(4001, 'Authentication timeout');
        }
      }, 5000);

      ws.on('message', (raw) => {
        if (authenticated) return;
        try {
          const parsed = JSON.parse(String(raw)) as {
            type?: string;
            token?: string;
          };
          const cookieAccessToken = parseCookies(_req.headers.cookie)[ACCESS_COOKIE_NAME];
          const frameToken =
            typeof parsed.token === 'string' && parsed.token && parsed.token !== 'cookie'
              ? parsed.token
              : cookieAccessToken;
          if (parsed.type !== 'auth' || !frameToken) {
            ws.close(4001, 'Authentication required');
            return;
          }
          const user = verifyAuthToken(frameToken, 'access');
          if (!user) {
            ws.close(4001, 'Invalid token');
            return;
          }

          clearTimeout(authTimer);

          if (channel.kind === 'queue') {
            authenticated = true;
            socketEntry = { ws, userId: user.id };
            queueClients.add(socketEntry);
            ws.send(
              JSON.stringify({
                type: 'queue:snapshot',
                jobs: listJobsForUser(user, 1, 50).results,
              })
            );
            return;
          }

          const { jobId } = channel;
          const existing = getJob(jobId);
          if (existing && !userCanAccessJob(user, existing)) {
            ws.close(4003, 'Forbidden');
            return;
          }

          authenticated = true;
          socketEntry = { ws, userId: user.id };
          if (!roomClients.has(jobId)) {
            roomClients.set(jobId, new Set());
          }
          roomClients.get(jobId)!.add(socketEntry);

          if (existing) {
            const snapshot: JobWsEvent = { type: 'job:snapshot', job: existing };
            ws.send(JSON.stringify(snapshot));
          }
        } catch {
          ws.close(4001, 'Malformed auth frame');
        }
      });

      ws.on('close', () => {
        clearTimeout(authTimer);
        if (!socketEntry) return;
        if (channel.kind === 'queue') {
          queueClients.delete(socketEntry);
          return;
        }
        const set = roomClients.get(channel.jobId);
        if (set) {
          set.delete(socketEntry);
          if (set.size === 0) {
            roomClients.delete(channel.jobId);
          }
        }
      });

      ws.on('error', (err) => {
        clearTimeout(authTimer);
        console.error('[LabPoc:WS] Client socket error ->', err.message);
      });
    }
  );

  function safeWsCloseCode(code?: number): number {
    if (
      typeof code === 'number' &&
      ((code >= 1000 &&
        code <= 1014 &&
        code !== 1004 &&
        code !== 1005 &&
        code !== 1006) ||
        (code >= 3000 && code <= 4999))
    ) {
      return code;
    }
    return 1000;
  }

  function safeCloseWebSocket(
    ws: WebSocket,
    code?: number,
    reason?: string
  ): void {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.close(safeWsCloseCode(code), reason);
      } catch {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      }
    } else if (ws.readyState === WebSocket.CONNECTING) {
      try {
        ws.terminate();
      } catch {
        // ignore
      }
    }
  }

  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(
        req.url || '/',
        `http://${req.headers.host || 'localhost'}`
      );
      const isQueue = url.pathname === '/ws/queue' || url.pathname === '/ws/queue/';
      const jobMatch = url.pathname.match(/^\/ws\/job\/([^/]+)\/?$/);

      if (!isQueue && !jobMatch) {
        return;
      }

      const djangoBackendUrl = getDjangoBackendUrl();
      if (djangoBackendUrl) {
        const upstreamUrl = `${resolveUpstreamWsBase(djangoBackendUrl)}${url.pathname}${url.search}`;
        const wsHeaders: Record<string, string> = {};
        if (req.headers.cookie) {
          wsHeaders.cookie = req.headers.cookie;
        }
        if (req.headers.origin) {
          wsHeaders.origin = req.headers.origin;
        }
        wss.handleUpgrade(req, socket, head, (clientWs) => {
          const upstreamWs = new WebSocket(upstreamUrl, { headers: wsHeaders });
          const pendingMessages: Array<{ data: Buffer | string; isBinary: boolean }> = [];

          clientWs.on('message', (data, isBinary) => {
            const payload = Buffer.isBuffer(data) || typeof data === 'string' ? data : Buffer.from(data as ArrayBuffer);
            if (upstreamWs.readyState === WebSocket.OPEN) {
              upstreamWs.send(payload, { binary: isBinary });
            } else if (upstreamWs.readyState === WebSocket.CONNECTING) {
              pendingMessages.push({ data: payload, isBinary });
            }
          });

          upstreamWs.on('open', () => {
            while (pendingMessages.length > 0 && upstreamWs.readyState === WebSocket.OPEN) {
              const msg = pendingMessages.shift()!;
              upstreamWs.send(msg.data, { binary: msg.isBinary });
            }
          });

          upstreamWs.on('message', (data, isBinary) => {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(data, { binary: isBinary });
            }
          });

          upstreamWs.on('close', (code) => {
            safeCloseWebSocket(clientWs, code);
          });

          upstreamWs.on('error', (err) => {
            console.error('[LabPoc:DjangoProxy] WS error ->', err.message);
            safeCloseWebSocket(clientWs, 1011, 'Upstream WebSocket error');
          });

          clientWs.on('close', (code) => {
            safeCloseWebSocket(upstreamWs, code);
          });

          clientWs.on('error', (err) => {
            console.error('[LabPoc:DjangoProxy] Client WS error ->', err.message);
            safeCloseWebSocket(upstreamWs, 1011, 'Client WebSocket error');
          });
        });
        return;
      }

      if (isQueue) {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req, { kind: 'queue' });
        });
        return;
      }
      if (jobMatch) {
        const jobId = decodeURIComponent(jobMatch[1]);
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req, { kind: 'job', jobId });
        });
      }
    } catch {
      socket.destroy();
    }
  });

  // =========================================================================
  // AUTHENTICATION ROUTES
  // =========================================================================

  app.get('/api/auth/status/', (_req, res) => {
    res.json(getAuthStatus());
  });

  app.post('/api/auth/bootstrap-operator/', (req, res) => {
    const result = bootstrapOperator({
      username: String(req.body?.username || ''),
      fullName: String(req.body?.fullName || ''),
      password: String(req.body?.password || ''),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const token = createAuthToken(result.user);
    const refreshToken = createRefreshToken(result.user);
    setAuthCookies(req, res, token, refreshToken);
    res.status(201).json({
      token,
      accessExpiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshExpiresIn: REFRESH_TOKEN_TTL_SECONDS,
      user: toPublicUser(result.user),
    });
  });

  app.post('/api/auth/register/', (req, res) => {
    const result = registerPatient({
      username: String(req.body?.username || ''),
      fullName: String(req.body?.fullName || ''),
      phone: req.body?.phone ? String(req.body.phone) : undefined,
      password: String(req.body?.password || ''),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const token = createAuthToken(result.user);
    const refreshToken = createRefreshToken(result.user);
    setAuthCookies(req, res, token, refreshToken);
    res.status(201).json({
      token,
      accessExpiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshExpiresIn: REFRESH_TOKEN_TTL_SECONDS,
      user: toPublicUser(result.user),
    });
  });

  app.post('/api/auth/login/', (req, res) => {
    const rawExpectedRole = req.body?.expectedRole;
    const expectedRole: UserRole | undefined =
      rawExpectedRole === 'operator' || rawExpectedRole === 'patient'
        ? rawExpectedRole
        : undefined;

    const result = loginUser({
      username: String(req.body?.username || ''),
      password: String(req.body?.password || ''),
      expectedRole,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const token = createAuthToken(result.user);
    const refreshToken = createRefreshToken(result.user);
    setAuthCookies(req, res, token, refreshToken);
    res.json({
      token,
      accessExpiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshExpiresIn: REFRESH_TOKEN_TTL_SECONDS,
      user: toPublicUser(result.user),
    });
  });

  app.post('/api/auth/refresh/', (req, res) => {
    if (!extractBearerToken(req) && !verifyCookieCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.', code: 'CSRF_FAILED' });
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    const rawRefresh =
      cookies[REFRESH_COOKIE_NAME] ||
      (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : '');

    if (!rawRefresh) {
      clearAuthCookies(req, res);
      res.status(401).json({
        error: 'نشست کاربری شما منقضی شده است. لطفاً دوباره وارد شوید.',
        code: 'REFRESH_REQUIRED',
      });
      return;
    }

    const user = verifyRefreshToken(rawRefresh);
    if (!user) {
      clearAuthCookies(req, res);
      res.status(401).json({
        error: 'نشست کاربری شما منقضی شده است. لطفاً دوباره وارد شوید.',
        code: 'INVALID_REFRESH_TOKEN',
      });
      return;
    }

    const accessToken = createAuthToken(user);
    const rotatedRefresh = createRefreshToken(user);
    setAuthCookies(req, res, accessToken, rotatedRefresh);
    res.json({
      token: accessToken,
      accessExpiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshExpiresIn: REFRESH_TOKEN_TTL_SECONDS,
      user: toPublicUser(user),
    });
  });

  app.get('/api/auth/me/', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      token: createAuthToken(req.authUser!),
      accessExpiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshExpiresIn: REFRESH_TOKEN_TTL_SECONDS,
      user: toPublicUser(req.authUser!),
    });
  });

  app.post('/api/auth/logout/', (req, res) => {
    if (!extractBearerToken(req) && req.headers.cookie && !verifyCookieCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.', code: 'CSRF_FAILED' });
      return;
    }
    clearAuthCookies(req, res);
    res.status(204).send();
  });

  // =========================================================================
  // BILLING & PLANS ROUTES (Patients pay; Operators are free/exempt)
  // =========================================================================

  app.get(
    '/api/billing/plans/',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      res.json({
        plans: BILLING_PLANS,
        user: toPublicUser(req.authUser!),
      });
    }
  );

  app.get(
    '/api/billing/history/',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      res.json({
        payments: listPaymentsForUser(req.authUser!),
      });
    }
  );

  app.post(
    '/api/billing/checkout/',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const result = purchasePlanForPatient({
        userId: req.authUser!.id,
        planId: String(req.body?.planId || ''),
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json({
        user: toPublicUser(result.user),
        payment: result.payment,
      });
    }
  );

  // =========================================================================
  // OPERATOR USER MANAGEMENT ROUTES
  // =========================================================================

  app.get(
    '/api/users/',
    requireAuth,
    requireOperator,
    (req: AuthenticatedRequest, res) => {
      res.json({
        users: listUsersForOperator(),
        payments: listPaymentsForUser(req.authUser!),
      });
    }
  );

  app.post(
    '/api/users/',
    requireAuth,
    requireOperator,
    (req: AuthenticatedRequest, res) => {
      const role: UserRole =
        req.body?.role === 'operator' ? 'operator' : 'patient';
      const result = createUserByOperator({
        username: String(req.body?.username || ''),
        fullName: String(req.body?.fullName || ''),
        phone: req.body?.phone ? String(req.body.phone) : undefined,
        password: String(req.body?.password || ''),
        role,
        initialCredits:
          typeof req.body?.initialCredits === 'number'
            ? req.body.initialCredits
            : undefined,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json({ user: toPublicUser(result.user) });
    }
  );

  app.post(
    '/api/users/:id/credits/',
    requireAuth,
    requireOperator,
    (req: AuthenticatedRequest, res) => {
      const result = grantPatientCreditsByOperator({
        targetUserId: req.params.id,
        planId: String(req.body?.planId || 'pay_per_test'),
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json({
        user: toPublicUser(result.user),
        payment: result.payment,
      });
    }
  );

  // =========================================================================
  // PROTECTED UPLOADED IMAGES
  // =========================================================================

  app.get(
    '/api/uploads/:filename',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const safeName = path.basename(req.params.filename);
      const fullPath = path.resolve(RESOLVED_UPLOADS_DIR, safeName);
      if (!fullPath.startsWith(`${RESOLVED_UPLOADS_DIR}${path.sep}`)) {
        res.status(400).json({ error: 'نام فایل نامعتبر است.' });
        return;
      }
      if (!userCanAccessUpload(req.authUser!, safeName)) {
        res.status(403).json({ error: 'شما مجوز مشاهده این تصویر را ندارید.' });
        return;
      }
      if (!fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'تصویر یافت نشد.' });
        return;
      }
      res.sendFile(fullPath);
    }
  );

  // =========================================================================
  // PROTECTED JOBS PIPELINE ROUTES
  // =========================================================================

  // GET /api/jobs/ (paginated, role-filtered, newest first)
  app.get('/api/jobs/', requireAuth, (req: AuthenticatedRequest, res) => {
    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.page_size || 20);
    res.json(listJobsForUser(req.authUser!, page, pageSize));
  });

  // POST /api/jobs/ (create job + upload images; enforces patient payment entitlement)
  app.post(
    '/api/jobs/',
    requireAuth,
    upload.array('images', 20),
    (req: AuthenticatedRequest, res) => {
      const user = req.authUser!;
      const title = String(req.body?.title || '').trim();
      const rawCategory = String(req.body?.category || 'auto').trim();
      const isAutoCategory = rawCategory === 'auto' || !rawCategory;
      const category: TestCategory = (
        LAB_CATEGORIES as readonly string[]
      ).includes(rawCategory)
        ? (rawCategory as TestCategory)
        : 'چک‌آپ کامل';
      const files = (req.files as Express.Multer.File[]) || [];

      if (!title) {
        cleanupUploadedFiles(files);
        res.status(400).json({ error: 'عنوان آزمایش الزامی است.' });
        return;
      }
      if (files.length === 0) {
        res.status(400).json({
          error: 'حداقل یک تصویر از برگه آزمایش باید بارگذاری شود.',
        });
        return;
      }

      // Enforce payment/plan entitlement for patients; operators are always exempt
      const entitlement = consumeAnalysisEntitlement(user.id);
      if (!entitlement.ok) {
        cleanupUploadedFiles(files);
        res.status(402).json({
          error: entitlement.error,
          code: 'PAYMENT_REQUIRED',
        });
        return;
      }

      let ownerId = user.id;
      let ownerName = user.fullName;
      let billingMode: JobBillingMode = entitlement.billingMode;
      if (user.role === 'operator' && typeof req.body?.owner_id === 'string') {
        const requestedOwner = getUserById(req.body.owner_id.trim());
        if (requestedOwner) {
          ownerId = requestedOwner.id;
          ownerName = requestedOwner.fullName;
          billingMode = 'operator_exempt';
        }
      }

      const jobId = crypto.randomUUID();
      const now = new Date().toISOString();
      const pages: PageArtifact[] = files.map((file, index) => ({
        pageNumber: index + 1,
        filename: file.filename,
        mimeType: file.mimetype || 'image/jpeg',
        url: `/api/uploads/${encodeURIComponent(file.filename)}`,
        status: 'pending',
      }));

      const rawTrisomyType = String(req.body?.trisomy_type || '').trim();
      const trisomyType: TrisomyTestType | undefined =
        category === 'غربالگری بارداری و تریزومی' &&
        (TRISOMY_TEST_TYPES as readonly string[]).includes(rawTrisomyType)
          ? (rawTrisomyType as TrisomyTestType)
          : undefined;
      const patientContext = String(req.body?.patient_context || '').trim();

      const newJob: AnalysisJob = {
        id: jobId,
        title,
        category,
        category_auto: isAutoCategory,
        ...(trisomyType ? { trisomy_type: trisomyType } : {}),
        ...(patientContext ? { patient_context: patientContext } : {}),
        owner_id: ownerId,
        owner_name: ownerName,
        billing_mode: billingMode,
        payment_amount_toman: entitlement.paymentAmountToman,
        status: 'pending',
        stage: 'queued',
        progress: 5,
        current_page: 1,
        page_count: pages.length,
        pages,
        ocr_text: '',
        ai_result: null,
        dart_health_score: null,
        error_message: null,
        created_at: now,
        updated_at: now,
      };

      createJobRecord(newJob);
      broadcastQueueSnapshot();
      console.info('[LabPoc:API] Created job ->', {
        jobId,
        title,
        category,
        role: user.role,
        billingMode,
        pagesCount: pages.length,
      });

      setImmediate(() => {
        void runAnalysisPipeline(jobId, broadcastToJob);
      });

      res.status(201).json({
        job_id: jobId,
        job: newJob,
        user: toPublicUser(entitlement.user),
      });
    }
  );

  // GET /api/jobs/:id/
  app.get('/api/jobs/:id/', requireAuth, (req: AuthenticatedRequest, res) => {
    const job = getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
      return;
    }
    if (!userCanAccessJob(req.authUser!, job)) {
      res.status(403).json({ error: 'شما مجوز مشاهده این آزمایش را ندارید.' });
      return;
    }
    res.json(job);
  });

  function applyOcrEdits(
    jobId: string,
    body: {
      pages?: Array<{ pageNumber: number; ocrText?: string }>;
      ocr_text?: string;
    }
  ): AnalysisJob | undefined {
    return updateJobRecord(jobId, (prev) => {
      let nextPages = prev.pages;
      if (Array.isArray(body.pages) && body.pages.length > 0) {
        const editsByPage = new Map<number, string>();
        for (const entry of body.pages) {
          if (typeof entry.pageNumber === 'number') {
            editsByPage.set(entry.pageNumber, String(entry.ocrText ?? ''));
          }
        }
        nextPages = prev.pages.map((p) => {
          if (!editsByPage.has(p.pageNumber)) return p;
          const edited = editsByPage.get(p.pageNumber)!.trim();
          return {
            ...p,
            ocrText: edited,
            status: edited ? 'extracted' : p.status,
            skipReasonFa: edited ? undefined : p.skipReasonFa,
          };
        });
      }

      let combined =
        typeof body.ocr_text === 'string' ? body.ocr_text.trim() : '';
      if (!combined && nextPages.length > 0) {
        combined = nextPages
          .filter((p) => (p.ocrText || '').trim().length > 0)
          .map((p) => `--- صفحه ${p.pageNumber} ---\n${(p.ocrText || '').trim()}`)
          .join('\n\n');
      }

      return {
        ...prev,
        pages: nextPages,
        ocr_text: combined,
      };
    });
  }

  // PATCH /api/jobs/:id/ocr/
  app.patch(
    '/api/jobs/:id/ocr/',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const existing = getJob(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
        return;
      }
      if (!userCanAccessJob(req.authUser!, existing)) {
        res.status(403).json({ error: 'شما مجوز ویرایش این آزمایش را ندارید.' });
        return;
      }
      const updated = applyOcrEdits(existing.id, req.body || {});
      if (!updated) {
        res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
        return;
      }
      broadcastToJob(updated.id, { type: 'job:snapshot', job: updated });
      res.json({ job: updated });
    }
  );

  // POST /api/jobs/:id/confirm-ocr/
  app.post(
    '/api/jobs/:id/confirm-ocr/',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const existing = getJob(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
        return;
      }
      if (!userCanAccessJob(req.authUser!, existing)) {
        res.status(403).json({ error: 'شما مجوز تایید این آزمایش را ندارید.' });
        return;
      }

      const updated = applyOcrEdits(existing.id, req.body || {});
      if (!updated || !updated.ocr_text.trim()) {
        res.status(400).json({
          error:
            'متن استخراج‌شده خالی است. لطفاً پیش از شروع تحلیل، متن برگه آزمایش را وارد کنید.',
        });
        return;
      }

      const queuedForAi = updateJobRecord(updated.id, (prev) => ({
        ...prev,
        status: 'processing',
        stage: 'ai_validating',
        progress: 60,
        error_message: null,
        ai_result: null,
        dart_health_score: null,
      }))!;

      broadcastToJob(queuedForAi.id, { type: 'job:snapshot', job: queuedForAi });
      broadcastQueueSnapshot();

      console.info('[LabPoc:API] Confirm OCR -> starting AI phase', {
        jobId: queuedForAi.id,
        ocrChars: queuedForAi.ocr_text.length,
      });

      setImmediate(() => {
        void runAiAnalysisPipeline(queuedForAi.id, broadcastToJob);
      });

      res.json({ status: 'started', job_id: queuedForAi.id, job: queuedForAi });
    }
  );

  // POST /api/jobs/:id/retry/
  app.post(
    '/api/jobs/:id/retry/',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const job = getJob(req.params.id);
      if (!job) {
        res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
        return;
      }
      if (!userCanAccessJob(req.authUser!, job)) {
        res.status(403).json({ error: 'شما مجوز اجرای مجدد این آزمایش را ندارید.' });
        return;
      }
      const aiOnly =
        req.body?.mode === 'ai_only' && Boolean(job.ocr_text?.trim());
      console.info('[LabPoc:API] Retry job ->', { jobId: job.id, aiOnly });
      setImmediate(() => {
        if (aiOnly) {
          void runAiAnalysisPipeline(job.id, broadcastToJob);
        } else {
          void runAnalysisPipeline(job.id, broadcastToJob);
        }
      });
      res.json({ status: 'restarted', job_id: job.id });
    }
  );

  // DELETE /api/jobs/:id/
  app.delete(
    '/api/jobs/:id/',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const existing = getJob(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
        return;
      }
      if (!userCanAccessJob(req.authUser!, existing)) {
        res.status(403).json({ error: 'شما مجوز حذف این آزمایش را ندارید.' });
        return;
      }
      const deleted = deleteJobRecord(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
        return;
      }
      broadcastQueueSnapshot();
      res.status(204).send();
    }
  );

  // =========================================================================
  // SERVER FIRST-RUN SETUP WIZARD ROUTES
  // =========================================================================

  app.get('/api/setup/status/', (req, res) => {
    const settings = getLlmSettings();
    const authStatus = getAuthStatus();
    const envStatus = getServerEnvStatus(settings);

    let isOperatorCaller = false;
    const rawAuth = req.headers.authorization;
    if (typeof rawAuth === 'string' && rawAuth.startsWith('Bearer ')) {
      const authUser = verifyAuthToken(rawAuth.slice(7).trim());
      if (authUser?.role === 'operator') {
        isOperatorCaller = true;
      }
    }

    res.json({
      setupCompleted: Boolean(settings.setupCompleted),
      setupCompletedAt: settings.setupCompletedAt ?? null,
      defaultOcrEngine: 'paddle_easy_ocr',
      defaultLocalOcrEngine: 'granite_docling_v2_500m',
      ocrEngine: settings.ocrEngine,
      localOcrEngine: settings.localOcrEngine,
      needsOperatorBootstrap: authStatus.needsOperatorBootstrap,
      operatorConfigured: authStatus.operatorConfigured,
      envStatus: isOperatorCaller
        ? envStatus
        : {
            customEnvConfigured: envStatus.customEnvConfigured,
            activeEnvVarName: '',
            azureKeyConfigured: envStatus.azureKeyConfigured,
            azureEnvVarName: '',
            googleVisionKeyConfigured: envStatus.googleVisionKeyConfigured,
            googleVisionEnvVarName: '',
            localOcrKeyConfigured: envStatus.localOcrKeyConfigured,
            localOcrEnvVarName: '',
          },
      ...(isOperatorCaller
        ? {
            settingsSummary: {
              localOcrUrl: settings.localOcrUrl,
              localOcrUseGpu: settings.localOcrUseGpu,
              localOcrKeyEnvVar: settings.localOcrKeyEnvVar,
              provider: settings.provider,
              llmBaseUrl: settings.llmBaseUrl,
              llmModel: settings.llmModel,
              ocrModel: settings.ocrModel,
              apiKeyEnvVar: settings.apiKeyEnvVar,
              azureDocEndpoint: settings.azureDocEndpoint,
              azureDocKeyEnvVar: settings.azureDocKeyEnvVar,
              googleVisionEndpoint: settings.googleVisionEndpoint,
              googleVisionKeyEnvVar: settings.googleVisionKeyEnvVar,
              skipBlurryPages: settings.skipBlurryPages,
              minOcrQuality: settings.minOcrQuality,
              trisomyHighRiskCutoff: settings.trisomyHighRiskCutoff,
            },
          }
        : {}),
    });
  });

  app.get(
    '/api/setup/ocr-model/status/',
    requireAuth,
    requireOperator,
    async (req, res) => {
      const settings = getLlmSettings();
      const rawOverride =
        typeof req.query.localOcrUrl === 'string'
          ? req.query.localOcrUrl.trim()
          : '';
      if (rawOverride && !isSafeServiceHttpUrl(rawOverride)) {
        res.status(400).json({
          error: 'آدرس سرویس OCR محلی معتبر نیست.',
        });
        return;
      }
      const modelStatus = await fetchLocalOcrModelStatus(
        settings,
        rawOverride || undefined
      );
      res.json(modelStatus);
    }
  );

  app.post(
    '/api/setup/ocr-model/status/',
    requireAuth,
    requireOperator,
    async (req, res) => {
      const settings = getLlmSettings();
      const body = (req.body || {}) as {
        localOcrUrl?: string;
        localOcrKeyEnvVar?: string;
      };
      const rawOverride =
        typeof body.localOcrUrl === 'string' ? body.localOcrUrl.trim() : '';
      if (rawOverride && !isSafeServiceHttpUrl(rawOverride)) {
        res.status(400).json({
          error: 'آدرس سرویس OCR محلی معتبر نیست.',
        });
        return;
      }
      const merged: LlmSettings = {
        ...settings,
        ...(typeof body.localOcrKeyEnvVar === 'string' &&
        /^[A-Z][A-Z0-9_]*$/.test(body.localOcrKeyEnvVar.trim().toUpperCase())
          ? { localOcrKeyEnvVar: body.localOcrKeyEnvVar.trim().toUpperCase() }
          : {}),
      };
      const modelStatus = await fetchLocalOcrModelStatus(
        merged,
        rawOverride || undefined
      );
      res.json(modelStatus);
    }
  );

  app.post(
    '/api/setup/ocr-model/download/',
    requireAuth,
    requireOperator,
    async (req: AuthenticatedRequest, res) => {
      const settings = getLlmSettings();
      const body = (req.body || {}) as {
        localOcrUrl?: string;
        localOcrKeyEnvVar?: string;
        warmup?: boolean;
        useGpu?: boolean;
      };
      const rawOverride =
        typeof body.localOcrUrl === 'string' ? body.localOcrUrl.trim() : '';
      if (rawOverride && !isSafeServiceHttpUrl(rawOverride)) {
        res.status(400).json({
          error: 'آدرس سرویس OCR محلی معتبر نیست.',
        });
        return;
      }
      const merged: LlmSettings = {
        ...settings,
        ...(typeof body.localOcrKeyEnvVar === 'string' &&
        /^[A-Z][A-Z0-9_]*$/.test(body.localOcrKeyEnvVar.trim().toUpperCase())
          ? { localOcrKeyEnvVar: body.localOcrKeyEnvVar.trim().toUpperCase() }
          : {}),
      };
      const result = await triggerLocalOcrModelDownload(merged, {
        overrideUrl: rawOverride || undefined,
        warmup: body.warmup !== false,
        useGpu:
          typeof body.useGpu === 'boolean' ? body.useGpu : settings.localOcrUseGpu,
      });

      recordSystemLog({
        level: result.reachable ? 'info' : 'warn',
        source: 'ocr',
        username: req.authUser?.username,
        message: result.reachable
          ? 'درخواست دانلود مدل Granite Docling V2 (500M) ارسال شد.'
          : 'درخواست دانلود مدل ناموفق بود: سرویس OCR در دسترس نیست.',
        details: {
          serviceUrl: result.serviceUrl,
          status: result.status,
          repoId: result.repoId,
        },
      });

      res.status(result.reachable ? 202 : 502).json(result);
    }
  );

  app.get(
    '/api/setup/ocr-torch/status/',
    requireAuth,
    requireOperator,
    async (req, res) => {
      const settings = getLlmSettings();
      const rawOverride =
        typeof req.query.localOcrUrl === 'string'
          ? req.query.localOcrUrl.trim()
          : '';
      if (rawOverride && !isSafeServiceHttpUrl(rawOverride)) {
        res.status(400).json({ error: 'آدرس سرویس OCR محلی معتبر نیست.' });
        return;
      }
      const status = await fetchLocalOcrTorchStatus(
        settings,
        rawOverride || undefined
      );
      res.json(status);
    }
  );

  app.post(
    '/api/setup/ocr-torch/status/',
    requireAuth,
    requireOperator,
    async (req, res) => {
      const settings = getLlmSettings();
      const body = (req.body || {}) as {
        localOcrUrl?: string;
        localOcrKeyEnvVar?: string;
      };
      const rawOverride =
        typeof body.localOcrUrl === 'string' ? body.localOcrUrl.trim() : '';
      if (rawOverride && !isSafeServiceHttpUrl(rawOverride)) {
        res.status(400).json({ error: 'آدرس سرویس OCR محلی معتبر نیست.' });
        return;
      }
      const merged: LlmSettings = {
        ...settings,
        ...(typeof body.localOcrKeyEnvVar === 'string' &&
        /^[A-Z][A-Z0-9_]*$/.test(body.localOcrKeyEnvVar.trim().toUpperCase())
          ? { localOcrKeyEnvVar: body.localOcrKeyEnvVar.trim().toUpperCase() }
          : {}),
      };
      const status = await fetchLocalOcrTorchStatus(
        merged,
        rawOverride || undefined
      );
      res.json(status);
    }
  );

  app.post(
    '/api/setup/ocr-torch/install/',
    requireAuth,
    requireOperator,
    async (req: AuthenticatedRequest, res) => {
      const settings = getLlmSettings();
      const body = (req.body || {}) as {
        localOcrUrl?: string;
        localOcrKeyEnvVar?: string;
        variant?: string;
      };
      const rawOverride =
        typeof body.localOcrUrl === 'string' ? body.localOcrUrl.trim() : '';
      if (rawOverride && !isSafeServiceHttpUrl(rawOverride)) {
        res.status(400).json({ error: 'آدرس سرویس OCR محلی معتبر نیست.' });
        return;
      }
      const allowedVariants = new Set([
        'cuda',
        'cu118',
        'cu121',
        'cu124',
        'cu126',
        'cu128',
        'cpu',
      ]);
      const requestedVariant =
        typeof body.variant === 'string'
          ? body.variant.trim().toLowerCase()
          : 'cu124';
      const variant = allowedVariants.has(requestedVariant)
        ? requestedVariant
        : 'cu124';
      const merged: LlmSettings = {
        ...settings,
        ...(typeof body.localOcrKeyEnvVar === 'string' &&
        /^[A-Z][A-Z0-9_]*$/.test(body.localOcrKeyEnvVar.trim().toUpperCase())
          ? { localOcrKeyEnvVar: body.localOcrKeyEnvVar.trim().toUpperCase() }
          : {}),
      };
      const result = await triggerLocalOcrTorchInstall(merged, {
        overrideUrl: rawOverride || undefined,
        variant,
      });

      recordSystemLog({
        level: result.reachable ? 'info' : 'warn',
        source: 'ocr',
        username: req.authUser?.username,
        message: result.reachable
          ? `درخواست نصب PyTorch (${variant}) روی سرویس OCR ارسال شد.`
          : 'شروع نصب PyTorch GPU ناموفق بود: سرویس OCR در دسترس نیست.',
        details: {
          status: result.status,
          targetVariant: result.targetVariant,
          error: result.error,
        },
      });

      res.status(result.reachable ? 202 : 502).json(result);
    }
  );

  app.post(
    '/api/setup/complete/',
    requireAuth,
    requireOperator,
    (req: AuthenticatedRequest, res) => {
      try {
        const body = (req.body || {}) as Partial<LlmSettings>;
        const updated = completeServerSetup({
          ...body,
          ocrEngine: body.ocrEngine || 'paddle_easy_ocr',
          localOcrEngine: 'granite_docling_v2_500m',
        });
        recordSystemLog({
          level: 'info',
          source: 'settings',
          username: req.authUser?.username,
          message: 'راه‌اندازی اولیه سرور لب‌پاک با موفقیت تکمیل شد.',
          details: {
            ocrEngine: updated.ocrEngine,
            localOcrEngine: updated.localOcrEngine,
            provider: updated.provider,
            llmModel: updated.llmModel,
          },
        });
        res.json({
          ok: true,
          settings: updated,
          envStatus: getServerEnvStatus(updated),
          setupCompleted: true,
          setupCompletedAt: updated.setupCompletedAt ?? null,
        });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'تکمیل راه‌اندازی اولیه با خطا مواجه شد.',
        });
      }
    }
  );

  // =========================================================================
  // OPERATOR-ONLY SETTINGS ROUTES
  // =========================================================================

  app.get(
    '/api/settings/',
    requireAuth,
    requireOperator,
    (_req, res) => {
      const settings = getLlmSettings();
      res.json({
        settings,
        envStatus: getServerEnvStatus(settings),
        defaultGeneralPrompt: DEFAULT_GENERAL_PROMPT,
        defaultTrisomyPrompt: DEFAULT_TRISOMY_PROMPT,
      });
    }
  );

  app.put(
    '/api/settings/',
    requireAuth,
    requireOperator,
    (req, res) => {
      try {
        const updated = updateLlmSettings((req.body || {}) as Partial<LlmSettings>);
        res.json({
          settings: updated,
          envStatus: getServerEnvStatus(updated),
          defaultGeneralPrompt: DEFAULT_GENERAL_PROMPT,
          defaultTrisomyPrompt: DEFAULT_TRISOMY_PROMPT,
        });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error ? err.message : 'تنظیمات ارسالی معتبر نیست.',
        });
      }
    }
  );

  app.post(
    '/api/settings/reset-prompt/',
    requireAuth,
    requireOperator,
    (_req, res) => {
      const updated = resetGeneralPrompt();
      res.json({
        settings: updated,
        envStatus: getServerEnvStatus(updated),
        defaultGeneralPrompt: DEFAULT_GENERAL_PROMPT,
        defaultTrisomyPrompt: DEFAULT_TRISOMY_PROMPT,
      });
    }
  );

  app.post(
    '/api/settings/reset-trisomy-prompt/',
    requireAuth,
    requireOperator,
    (_req, res) => {
      const updated = resetTrisomyPrompt();
      res.json({
        settings: updated,
        envStatus: getServerEnvStatus(updated),
        defaultGeneralPrompt: DEFAULT_GENERAL_PROMPT,
        defaultTrisomyPrompt: DEFAULT_TRISOMY_PROMPT,
      });
    }
  );

  app.post(
    '/api/settings/test/',
    requireAuth,
    requireOperator,
    async (req, res) => {
      const current = getLlmSettings();
      const override = (req.body || {}) as Partial<LlmSettings>;
      const provider =
        override.provider === 'openai' ||
        override.provider === 'openrouter' ||
        override.provider === 'openai_compatible'
          ? override.provider
          : current.provider;
      const started = Date.now();

      const baseUrl = (
        typeof override.llmBaseUrl === 'string'
          ? override.llmBaseUrl
          : current.llmBaseUrl
      )
        .trim()
        .replace(/\/+$/, '');
      const model =
        (typeof override.llmModel === 'string'
          ? override.llmModel
          : current.llmModel
        ).trim() || 'nmotron-opencode';
      const envVarName =
        (typeof override.apiKeyEnvVar === 'string'
          ? override.apiKeyEnvVar
          : current.apiKeyEnvVar
        ).trim() || 'LLM_API_KEY';

      if (!baseUrl || !/^https?:\/\//.test(baseUrl)) {
        res.status(400).json({
          ok: false,
          provider,
          model,
          message: 'آدرس سرور مدل (Base URL) معتبر نیست.',
        });
        return;
      }

      const apiKey =
        process.env[envVarName] || process.env.LLM_API_KEY || 'not-needed';
      const modelsEndpoint = buildOpenAiEndpoint(baseUrl, '/models');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const probe = await fetch(modelsEndpoint, {
          method: 'GET',
          signal: controller.signal,
          headers: { Authorization: `Bearer ${apiKey}` },
        });
        const latencyMs = Date.now() - started;
        if (probe.ok) {
          res.json({
            ok: true,
            provider,
            model,
            latencyMs,
            message: `اتصال به سرور مدل با موفقیت برقرار شد (${latencyMs}ms).`,
          });
          return;
        }
        res.json({
          ok: false,
          provider,
          model,
          latencyMs,
          message: `سرور مدل کد خطای ${probe.status} برگرداند.`,
        });
      } catch (err) {
        const cause =
          err && typeof err === 'object' && 'cause' in err && err.cause && typeof err.cause === 'object'
            ? (err.cause as { code?: unknown; hostname?: unknown })
            : null;
        const code = typeof cause?.code === 'string' ? cause.code : undefined;
        let msg = 'امکان برقراری ارتباط با آدرس سرور مدل وجود نداشت.';
        if (err instanceof Error && err.name === 'AbortError') {
          msg = 'زمان انتظار برای اتصال به سرور مدل به پایان رسید.';
        } else if (code === 'ENOTFOUND') {
          msg = `نام میزبان سرور مدل (${typeof cause?.hostname === 'string' ? cause.hostname : baseUrl}) پیدا نشد.`;
        } else if (code === 'ECONNREFUSED') {
          msg = `سرور مدل در آدرس ${baseUrl} در حال اجرا نیست (اتصال رد شد).`;
        }
        console.warn('[LabPoc:API] LLM connection test unreachable ->', {
          provider,
          baseUrl,
          code: code || (err instanceof Error ? err.name : 'unknown'),
        });
        res.json({
          ok: false,
          provider,
          model,
          message: msg,
        });
      } finally {
        clearTimeout(timer);
      }
    }
  );

  app.post(
    '/api/settings/test-ocr/',
    requireAuth,
    requireOperator,
    async (req, res) => {
      const current = getLlmSettings();
      const override = (req.body || {}) as Partial<LlmSettings>;
      const merged: LlmSettings = {
        ...current,
        ...override,
      };

      const result = await testOcrConnection(merged);
      if (!result.ok) {
        console.warn('[LabPoc:API] OCR test unreachable/failed ->', result);
      }
      res.json(result);
    }
  );

  app.get('/api/logs/', requireAuth, requireOperator, (req, res) => {
    const settings = getLlmSettings();
    const envStatus = getServerEnvStatus(settings);
    const level = typeof req.query.level === 'string' ? req.query.level : undefined;
    const source = typeof req.query.source === 'string' ? req.query.source : undefined;
    const search = typeof req.query.q === 'string' ? req.query.q : undefined;
    const jobId = typeof req.query.jobId === 'string' ? req.query.jobId : undefined;
    const rawLimit =
      typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 250;
    const limit = Number.isFinite(rawLimit) ? rawLimit : 250;

    const { logs, total } = querySystemLogs({
      level,
      source,
      search,
      jobId,
      limit,
    });

    res.json({
      logs,
      total,
      backendMode: 'express',
      diagnostics: {
        ocrEngine: settings.ocrEngine,
        provider: settings.provider,
        llmBaseUrl: settings.llmBaseUrl,
        llmModel: settings.llmModel,
        ocrModel: settings.ocrModel,
        apiKeyEnvVar: envStatus.activeEnvVarName,
        apiKeyConfigured: envStatus.customEnvConfigured,
        azureKeyConfigured: envStatus.azureKeyConfigured,
        googleVisionKeyConfigured: envStatus.googleVisionKeyConfigured,
        localOcrKeyConfigured: envStatus.localOcrKeyConfigured,
      },
    });
  });

  app.delete(
    '/api/logs/',
    requireAuth,
    requireOperator,
    (req: AuthenticatedRequest, res) => {
      clearSystemLogs(req.authUser?.username);
      res.json({ ok: true });
    }
  );

  // Central Express error handler for Multer / JSON / API errors
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      console.error('[LabPoc:ExpressError]', req.method, req.originalUrl, err);
      if (res.headersSent) {
        next(err);
        return;
      }
      const message =
        err instanceof Error ? err.message : 'خطای داخلی سرور رخ داد.';
      res.status(400).json({ error: message });
    }
  );

  // Mount Vite in dev or serve static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server },
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    const active = getLlmSettings();
    console.log(`LabPoc server listening on http://0.0.0.0:${PORT}`);
    const activeDjangoUrl = getDjangoBackendUrl();
    console.info('[LabPoc:Startup] Config ->', {
      nodeEnv: process.env.NODE_ENV || 'development',
      mode: activeDjangoUrl ? `django-proxy (${activeDjangoUrl})` : 'express-standalone',
      ocrEngine: active.ocrEngine,
      localOcrUrl: active.localOcrUrl,
      provider: active.provider,
      llmBaseUrl: active.llmBaseUrl,
      llmModel: active.llmModel,
      operatorEnvConfigured: Boolean((process.env.OPERATOR_PASSCODE || '').trim()),
    });
  });
}

startServer().catch((err) => {
  console.error('Failed to start LabPoc server:', err);
  process.exit(1);
});
