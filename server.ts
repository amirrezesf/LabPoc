import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { testOcrConnection } from './server/ocrProviders.ts';
import {
  runAiAnalysisPipeline,
  runAnalysisPipeline,
} from './server/pipeline.ts';
import {
  buildOpenAiEndpoint,
  DEFAULT_GENERAL_PROMPT,
  DEFAULT_TRISOMY_PROMPT,
  getLlmSettings,
  getServerEnvStatus,
  resetGeneralPrompt,
  resetTrisomyPrompt,
  updateLlmSettings,
} from './server/settingsStore.ts';
import {
  createJobRecord,
  deleteJobRecord,
  getJob,
  listJobs,
  updateJobRecord,
  UPLOADS_DIR,
} from './server/store.ts';
import {
  LAB_CATEGORIES,
  TRISOMY_TEST_TYPES,
  type AnalysisJob,
  type JobWsEvent,
  type LlmSettings,
  type PageArtifact,
  type TestCategory,
  type TrisomyTestType,
} from './src/types/lab.ts';

const PORT = 4404;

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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const roomClients = new Map<string, Set<WebSocket>>();
  const queueClients = new Set<WebSocket>();

  function broadcastQueueSnapshot() {
    if (queueClients.size === 0) return;
    const payload = JSON.stringify({
      type: 'queue:snapshot',
      jobs: listJobs(1, 50).results,
    });
    for (const ws of queueClients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }

  function broadcastToJob(jobId: string, event: JobWsEvent) {
    const payload = JSON.stringify(event);
    const clients = roomClients.get(jobId);
    if (clients) {
      for (const ws of clients) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(payload);
        }
      }
    }
    for (const ws of queueClients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }

  wss.on(
    'connection',
    (ws: WebSocket, _req: http.IncomingMessage, channel: { kind: 'job'; jobId: string } | { kind: 'queue' }) => {
      if (channel.kind === 'queue') {
        queueClients.add(ws);
        ws.send(
          JSON.stringify({
            type: 'queue:snapshot',
            jobs: listJobs(1, 50).results,
          })
        );
        ws.on('close', () => {
          queueClients.delete(ws);
        });
        return;
      }

      const { jobId } = channel;
      if (!roomClients.has(jobId)) {
        roomClients.set(jobId, new Set());
      }
      roomClients.get(jobId)!.add(ws);

      const existing = getJob(jobId);
      if (existing) {
        const snapshot: JobWsEvent = { type: 'job:snapshot', job: existing };
        ws.send(JSON.stringify(snapshot));
      }

      ws.on('close', () => {
        const set = roomClients.get(jobId);
        if (set) {
          set.delete(ws);
          if (set.size === 0) {
            roomClients.delete(jobId);
          }
        }
      });
    }
  );

  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname === '/ws/queue' || url.pathname === '/ws/queue/') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req, { kind: 'queue' });
        });
        return;
      }
      const match = url.pathname.match(/^\/ws\/job\/([^/]+)\/?$/);
      if (match) {
        const jobId = decodeURIComponent(match[1]);
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req, { kind: 'job', jobId });
        });
      }
    } catch {
      socket.destroy();
    }
  });

  // Serve uploaded images
  app.get('/api/uploads/:filename', (req, res) => {
    const safeName = path.basename(req.params.filename);
    const fullPath = path.join(UPLOADS_DIR, safeName);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'تصویر یافت نشد.' });
      return;
    }
    res.sendFile(fullPath);
  });

  // GET /api/jobs/ (paginated, newest first)
  app.get('/api/jobs/', (req, res) => {
    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.page_size || 20);
    res.json(listJobs(page, pageSize));
  });

  // POST /api/jobs/ (create job + upload images)
  app.post('/api/jobs/', upload.array('images', 20), (req, res) => {
    const title = String(req.body?.title || '').trim();
    const rawCategory = String(req.body?.category || 'auto').trim();
    const isAutoCategory = rawCategory === 'auto' || !rawCategory;
    const category: TestCategory = (LAB_CATEGORIES as readonly string[]).includes(rawCategory)
      ? (rawCategory as TestCategory)
      : 'چک‌آپ کامل';
    const files = (req.files as Express.Multer.File[]) || [];

    if (!title) {
      res.status(400).json({ error: 'عنوان آزمایش الزامی است.' });
      return;
    }
    if (files.length === 0) {
      res.status(400).json({ error: 'حداقل یک تصویر از برگه آزمایش باید بارگذاری شود.' });
      return;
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
      pagesCount: pages.length,
    });

    // Trigger asynchronous background pipeline (OCR -> AI -> Save)
    setImmediate(() => {
      void runAnalysisPipeline(jobId, broadcastToJob);
    });

    res.status(201).json({ job_id: jobId, job: newJob });
  });

  // GET /api/jobs/:id/
  app.get('/api/jobs/:id/', (req, res) => {
    const job = getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
      return;
    }
    res.json(job);
  });

  // Helper to apply user-edited OCR text (per-page or combined)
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

  // PATCH /api/jobs/:id/ocr/ (save edited OCR draft without starting LLM yet)
  app.patch('/api/jobs/:id/ocr/', (req, res) => {
    const existing = getJob(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
      return;
    }
    const updated = applyOcrEdits(existing.id, req.body || {});
    if (!updated) {
      res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
      return;
    }
    broadcastToJob(updated.id, { type: 'job:snapshot', job: updated });
    res.json({ job: updated });
  });

  // POST /api/jobs/:id/confirm-ocr/ (save edited OCR text & start LLM analysis)
  app.post('/api/jobs/:id/confirm-ocr/', (req, res) => {
    const existing = getJob(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
      return;
    }

    const updated = applyOcrEdits(existing.id, req.body || {});
    if (!updated || !updated.ocr_text.trim()) {
      res.status(400).json({
        error: 'متن استخراج‌شده خالی است. لطفاً پیش از شروع تحلیل، متن برگه آزمایش را وارد کنید.',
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
  });

  // POST /api/jobs/:id/retry/
  app.post('/api/jobs/:id/retry/', (req, res) => {
    const job = getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
      return;
    }
    const aiOnly = req.body?.mode === 'ai_only' && Boolean(job.ocr_text?.trim());
    console.info('[LabPoc:API] Retry job ->', { jobId: job.id, aiOnly });
    setImmediate(() => {
      if (aiOnly) {
        void runAiAnalysisPipeline(job.id, broadcastToJob);
      } else {
        void runAnalysisPipeline(job.id, broadcastToJob);
      }
    });
    res.json({ status: 'restarted', job_id: job.id });
  });

  // DELETE /api/jobs/:id/
  app.delete('/api/jobs/:id/', (req, res) => {
    const deleted = deleteJobRecord(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
      return;
    }
    broadcastQueueSnapshot();
    res.status(204).send();
  });

  // GET /api/settings/ (LLM config + editable admin prompts + safe env status booleans)
  app.get('/api/settings/', (_req, res) => {
    const settings = getLlmSettings();
    res.json({
      settings,
      envStatus: getServerEnvStatus(settings),
      defaultGeneralPrompt: DEFAULT_GENERAL_PROMPT,
      defaultTrisomyPrompt: DEFAULT_TRISOMY_PROMPT,
    });
  });

  // PUT /api/settings/
  app.put('/api/settings/', (req, res) => {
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
        error: err instanceof Error ? err.message : 'تنظیمات ارسالی معتبر نیست.',
      });
    }
  });

  // POST /api/settings/reset-prompt/
  app.post('/api/settings/reset-prompt/', (_req, res) => {
    const updated = resetGeneralPrompt();
    res.json({
      settings: updated,
      envStatus: getServerEnvStatus(updated),
      defaultGeneralPrompt: DEFAULT_GENERAL_PROMPT,
      defaultTrisomyPrompt: DEFAULT_TRISOMY_PROMPT,
    });
  });

  // POST /api/settings/reset-trisomy-prompt/
  app.post('/api/settings/reset-trisomy-prompt/', (_req, res) => {
    const updated = resetTrisomyPrompt();
    res.json({
      settings: updated,
      envStatus: getServerEnvStatus(updated),
      defaultGeneralPrompt: DEFAULT_GENERAL_PROMPT,
      defaultTrisomyPrompt: DEFAULT_TRISOMY_PROMPT,
    });
  });

  // POST /api/settings/test/ (server-side LLM connection probe)
  app.post('/api/settings/test/', async (req, res) => {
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
    console.info('[LabPoc:API] Probing LLM ->', {
      modelsEndpoint,
      provider,
      model,
      hasApiKey: apiKey !== 'not-needed',
    });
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
        console.info('[LabPoc:API] LLM probe OK ->', { modelsEndpoint, latencyMs });
        res.json({
          ok: true,
          provider,
          model,
          latencyMs,
          message: `اتصال به سرور مدل با موفقیت برقرار شد (${latencyMs}ms).`,
        });
        return;
      }
      const errBody = await probe.text().catch(() => '');
      console.error('[LabPoc:API] LLM probe HTTP error ->', probe.status, modelsEndpoint, errBody.slice(0, 400));
      res.status(502).json({
        ok: false,
        provider,
        model,
        latencyMs,
        message: `سرور مدل کد خطای ${probe.status} برگرداند.`,
      });
    } catch (err) {
      console.error('[LabPoc:API] LLM probe exception ->', modelsEndpoint, err);
      res.status(502).json({
        ok: false,
        provider,
        model,
        message:
          err instanceof Error && err.name === 'AbortError'
            ? 'زمان انتظار برای اتصال به سرور مدل به پایان رسید.'
            : 'امکان برقراری ارتباط با آدرس سرور مدل وجود نداشت.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  // POST /api/settings/test-ocr/ (server-side OCR engine probe)
  app.post('/api/settings/test-ocr/', async (req, res) => {
    const current = getLlmSettings();
    const override = (req.body || {}) as Partial<LlmSettings>;
    const merged: LlmSettings = {
      ...current,
      ...override,
    };

    const result = await testOcrConnection(merged);
    if (result.ok) {
      res.json(result);
    } else {
      console.error('[LabPoc:API] OCR test failed ->', result);
      res.status(502).json(result);
    }
  });

  // Central Express error handler for Multer / JSON / API errors
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error('[LabPoc:ExpressError]', req.method, req.originalUrl, err);
    if (res.headersSent) {
      next(err);
      return;
    }
    const message = err instanceof Error ? err.message : 'خطای داخلی سرور رخ داد.';
    res.status(400).json({ error: message });
  });

  // Mount Vite in dev or serve static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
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

  server.listen(PORT, '127.0.0.1', () => {
    const active = getLlmSettings();
    console.log(`LabPoc server listening on http://127.0.0.1:${PORT}`);
    console.info('[LabPoc:Startup] Config ->', {
      nodeEnv: process.env.NODE_ENV || 'development',
      ocrEngine: active.ocrEngine,
      localOcrUrl: active.localOcrUrl,
      provider: active.provider,
      llmBaseUrl: active.llmBaseUrl,
      llmModel: active.llmModel,
    });
  });
}

startServer().catch((err) => {
  console.error('Failed to start LabPoc server:', err);
  process.exit(1);
});
