import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { runAnalysisPipeline } from './server/pipeline.ts';
import {
  createJobRecord,
  deleteJobRecord,
  getJob,
  listJobs,
  UPLOADS_DIR,
} from './server/store.ts';
import {
  LAB_CATEGORIES,
  TRISOMY_TEST_TYPES,
  type AnalysisJob,
  type JobWsEvent,
  type PageArtifact,
  type TestCategory,
  type TrisomyTestType,
} from './src/types/lab.ts';

const PORT = 3000;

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

    const newJob: AnalysisJob = {
      id: jobId,
      title,
      category,
      category_auto: isAutoCategory,
      ...(trisomyType ? { trisomy_type: trisomyType } : {}),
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

  // POST /api/jobs/:id/retry/
  app.post('/api/jobs/:id/retry/', (req, res) => {
    const job = getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'آزمایش مورد نظر یافت نشد.' });
      return;
    }
    setImmediate(() => {
      void runAnalysisPipeline(job.id, broadcastToJob);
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

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`LabPoc server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start LabPoc server:', err);
  process.exit(1);
});
