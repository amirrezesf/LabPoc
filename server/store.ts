import fs from 'fs';
import path from 'path';
import { LAB_CATEGORIES, type AnalysisJob, type TestCategory } from '../src/types/lab.ts';
import type { StoredUserRecord } from './authStore.ts';
import { createMockLabJobs, createTrisomyMockJobs } from './seedData.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const JOBS_FILE = path.join(DATA_DIR, 'jobs.json');
const SEEDED_MARKER = path.join(DATA_DIR, '.seeded');
const TRISOMY_SEEDED_MARKER = path.join(DATA_DIR, '.seeded-trisomy');

function inferFallbackCategory(job: Partial<AnalysisJob>): TestCategory {
  if (job.category && (LAB_CATEGORIES as readonly string[]).includes(job.category)) {
    return job.category;
  }
  const text = `${job.title ?? ''} ${job.ai_result?.test_type ?? ''}`;
  if (
    text.includes('تریزومی') ||
    text.includes('بارداری') ||
    text.includes('غربالگری') ||
    text.includes('NIPT') ||
    text.includes('PAPP-A')
  ) {
    return 'غربالگری بارداری و تریزومی';
  }
  if (text.includes('تیروئید') || text.includes('هورمون')) return 'تیروئید و هورمون‌ها';
  if (text.includes('کبد')) return 'کبد و گوارش';
  if (text.includes('کلیه') || text.includes('الکترولیت')) return 'کلیه و مجاری ادراری';
  if (text.includes('قند') || text.includes('دیابت')) return 'قند و دیابت';
  if (text.includes('چربی') || text.includes('لیپید')) return 'چربی خون و قلب';
  if (text.includes('ویتامین')) return 'ویتامین‌ها و املاح';
  if (text.includes('شمارش خون') || text.includes('CBC')) return 'آزمایش خون (CBC)';
  return 'چک‌آپ کامل';
}

function ensureDirs(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  if (!fs.existsSync(JOBS_FILE)) {
    fs.writeFileSync(JOBS_FILE, JSON.stringify([], null, 2), 'utf-8');
  }
}

ensureDirs();

let jobsCache: AnalysisJob[] | null = null;

function loadJobsFromDisk(): AnalysisJob[] {
  ensureDirs();
  try {
    const raw = fs.readFileSync(JOBS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Fall back to empty array if file is unreadable
  }
  return [];
}

function persistJobs(jobs: AnalysisJob[]): void {
  ensureDirs();
  const tmpFile = `${JOBS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(jobs, null, 2), 'utf-8');
  fs.renameSync(tmpFile, JOBS_FILE);
}

function getJobsArray(): AnalysisJob[] {
  if (jobsCache === null) {
    jobsCache = loadJobsFromDisk();

    if (jobsCache.length === 0 && !fs.existsSync(SEEDED_MARKER)) {
      jobsCache = createMockLabJobs();
      persistJobs(jobsCache);
      fs.writeFileSync(SEEDED_MARKER, new Date().toISOString(), 'utf-8');
      fs.writeFileSync(TRISOMY_SEEDED_MARKER, new Date().toISOString(), 'utf-8');
    } else if (!fs.existsSync(TRISOMY_SEEDED_MARKER)) {
      const hasTrisomy = jobsCache.some(
        (j) => j.category === 'غربالگری بارداری و تریزومی'
      );
      if (!hasTrisomy) {
        jobsCache = [...createTrisomyMockJobs(), ...jobsCache];
        persistJobs(jobsCache);
      }
      fs.writeFileSync(TRISOMY_SEEDED_MARKER, new Date().toISOString(), 'utf-8');
    }

    let changed = false;
    for (const job of jobsCache) {
      if (!job.category || !(LAB_CATEGORIES as readonly string[]).includes(job.category)) {
        job.category = inferFallbackCategory(job);
        changed = true;
      }
      if (job.status === 'pending' || job.status === 'processing') {
        job.status = 'failed';
        job.stage = 'failed';
        job.error_message = 'پردازش بر اثر راه‌اندازی مجدد سرور متوقف شد. لطفاً مجدداً تلاش کنید.';
        job.updated_at = new Date().toISOString();
        changed = true;
      }
    }
    if (changed) {
      persistJobs(jobsCache);
    }
  }
  return jobsCache;
}

export function listJobs(page = 1, pageSize = 20): {
  count: number;
  page: number;
  page_size: number;
  results: AnalysisJob[];
} {
  const all = [...getJobsArray()].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
  const safePage = Math.max(1, page);
  const safeSize = Math.max(1, Math.min(100, pageSize));
  const start = (safePage - 1) * safeSize;
  return {
    count: all.length,
    page: safePage,
    page_size: safeSize,
    results: all.slice(start, start + safeSize),
  };
}

export function userCanAccessJob(
  user: StoredUserRecord,
  job: AnalysisJob
): boolean {
  if (user.role === 'operator') return true;
  return Boolean(job.owner_id && job.owner_id === user.id);
}

export function listJobsForUser(
  user: StoredUserRecord,
  page = 1,
  pageSize = 20
): {
  count: number;
  page: number;
  page_size: number;
  results: AnalysisJob[];
} {
  const visible = [...getJobsArray()]
    .filter((job) => userCanAccessJob(user, job))
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  const safePage = Math.max(1, page);
  const safeSize = Math.max(1, Math.min(100, pageSize));
  const start = (safePage - 1) * safeSize;
  return {
    count: visible.length,
    page: safePage,
    page_size: safeSize,
    results: visible.slice(start, start + safeSize),
  };
}

export function userCanAccessUpload(
  user: StoredUserRecord,
  safeFilename: string
): boolean {
  if (user.role === 'operator') return true;
  return getJobsArray().some(
    (job) =>
      userCanAccessJob(user, job) &&
      job.pages.some((p) => p.filename === safeFilename)
  );
}

export function getJob(id: string): AnalysisJob | undefined {
  return getJobsArray().find((j) => j.id === id);
}

export function createJobRecord(job: AnalysisJob): AnalysisJob {
  const jobs = getJobsArray();
  jobs.unshift(job);
  persistJobs(jobs);
  return job;
}

export function updateJobRecord(
  id: string,
  updater: (job: AnalysisJob) => AnalysisJob
): AnalysisJob | undefined {
  const jobs = getJobsArray();
  const idx = jobs.findIndex((j) => j.id === id);
  if (idx === -1) return undefined;
  const updated = updater({
    ...jobs[idx],
    updated_at: new Date().toISOString(),
  });
  jobs[idx] = updated;
  persistJobs(jobs);
  return updated;
}

export function deleteJobRecord(id: string): boolean {
  const jobs = getJobsArray();
  const idx = jobs.findIndex((j) => j.id === id);
  if (idx === -1) return false;
  const [removed] = jobs.splice(idx, 1);
  persistJobs(jobs);

  for (const page of removed.pages) {
    const filePath = path.join(UPLOADS_DIR, page.filename);
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
  return true;
}
