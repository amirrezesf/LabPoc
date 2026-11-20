import { useCallback, useEffect, useMemo, useState } from 'react';
import { Toaster, toast } from 'sonner';
import { AddLabResultScreen } from './components/AddLabResultScreen';
import { AdminSettingsScreen } from './components/AdminSettingsScreen';
import { AiAnalysisScreen } from './components/AiAnalysisScreen';
import { DashboardScreen } from './components/DashboardScreen';
import { type FilterMode, MacSidebar } from './components/MacSidebar';
import { OcrExtractionScreen } from './components/OcrExtractionScreen';
import { OcrReviewScreen } from './components/OcrReviewScreen';
import { ProcessingQueueScreen } from './components/ProcessingQueueScreen';
import { ResultDetailScreen } from './components/ResultDetailScreen';
import { type AppScreen, TopBar } from './components/TopBar';
import { TrisomyPregnancyScreen } from './components/TrisomyPregnancyScreen';
import { useJobSocket } from './hooks/useJobSocket';
import { useQueueSocket } from './hooks/useQueueSocket';
import {
  LAB_CATEGORIES,
  type AnalysisJob,
  type PaginatedJobsResponse,
  type TestCategory,
} from './types/lab';

function screenForJob(job: AnalysisJob): AppScreen {
  if (job.status === 'done') return 'detail';
  if (job.status === 'failed') return 'ai';
  if (job.stage === 'ocr_review') return 'ocr_review';
  if (job.stage === 'ocr' || job.stage === 'queued') return 'ocr';
  return 'ai';
}

export default function App() {
  const [screen, setScreen] = useState<AppScreen>('dashboard');
  const [jobs, setJobs] = useState<AnalysisJob[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(true);
  const [activeJob, setActiveJob] = useState<AnalysisJob | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<TestCategory | 'all'>('all');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [addInitialCategory, setAddInitialCategory] = useState<TestCategory>(
    LAB_CATEGORIES[0]
  );
  const [wallpaperError, setWallpaperError] = useState(false);

  const fetchJobs = useCallback(async () => {
    try {
      const res = await fetch('/api/jobs/?page=1&page_size=50');
      if (!res.ok) return;
      const data = (await res.json()) as PaginatedJobsResponse;
      setJobs(data.results || []);
    } finally {
      setLoadingJobs(false);
    }
  }, []);

  useEffect(() => {
    void fetchJobs();
  }, [fetchJobs]);

  const activeQueueCount = useMemo(
    () =>
      jobs.filter((j) => j.status === 'pending' || j.status === 'processing')
        .length,
    [jobs]
  );

  const activeJobId = activeJob?.id ?? null;
  const shouldListenJobSocket =
    Boolean(activeJobId) &&
    (screen === 'ocr' || screen === 'ocr_review' || screen === 'ai');

  const shouldListenQueueSocket =
    screen === 'queue' || activeQueueCount > 0;

  const handleWsJobUpdate = useCallback((updatedJob: AnalysisJob) => {
    setActiveJob(updatedJob);
    setJobs((prev) => {
      const exists = prev.some((j) => j.id === updatedJob.id);
      if (exists) {
        return prev.map((j) => (j.id === updatedJob.id ? updatedJob : j));
      }
      return [updatedJob, ...prev];
    });
    setScreen((prevScreen) => {
      if (prevScreen === 'ocr' || prevScreen === 'ai') {
        return screenForJob(updatedJob);
      }
      return prevScreen;
    });
  }, []);

  const handleQueueSnapshot = useCallback((snapshotJobs: AnalysisJob[]) => {
    setJobs(snapshotJobs);
    setLoadingJobs(false);
    setActiveJob((prev) => {
      if (!prev) return prev;
      return snapshotJobs.find((j) => j.id === prev.id) ?? prev;
    });
  }, []);

  const handleQueueJobEvent = useCallback((updatedJob: AnalysisJob) => {
    setJobs((prev) => {
      const exists = prev.some((j) => j.id === updatedJob.id);
      if (exists) {
        return prev.map((j) => (j.id === updatedJob.id ? updatedJob : j));
      }
      return [updatedJob, ...prev];
    });
    setActiveJob((prev) =>
      prev && prev.id === updatedJob.id ? updatedJob : prev
    );
  }, []);

  useJobSocket(activeJobId, shouldListenJobSocket, handleWsJobUpdate);
  useQueueSocket(
    shouldListenQueueSocket,
    handleQueueSnapshot,
    handleQueueJobEvent
  );

  const handleSelectJob = async (job: AnalysisJob) => {
    setActiveJob(job);
    setScreen(screenForJob(job));
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(job.id)}/`);
      if (res.ok) {
        const fresh = (await res.json()) as AnalysisJob;
        setActiveJob(fresh);
        setScreen(screenForJob(fresh));
      }
    } catch {
      // Keep optimistic job view
    }
  };

  const handleJobCreated = async (jobId: string) => {
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/`);
      if (res.ok) {
        const created = (await res.json()) as AnalysisJob;
        setActiveJob(created);
        setJobs((prev) => [created, ...prev.filter((j) => j.id !== created.id)]);
        setScreen(screenForJob(created));
        return;
      }
    } catch {
      // Fallback below
    }
    setScreen('dashboard');
    void fetchJobs();
  };

  const handleRetryJob = async (
    jobId: string,
    stayInCurrentView = false
  ) => {
    const targetJob =
      jobs.find((j) => j.id === jobId) ??
      (activeJob?.id === jobId ? activeJob : null);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/retry/`, {
        method: 'POST',
      });
      if (!res.ok) {
        toast.error('امکان شروع مجدد پردازش وجود نداشت.');
        return;
      }
      const hasImages = (targetJob?.pages?.length ?? 0) > 0;
      const patchJob = (j: AnalysisJob): AnalysisJob => ({
        ...j,
        status: 'processing',
        stage: hasImages ? 'ocr' : 'ai_validating',
        progress: hasImages ? 10 : 60,
        error_message: null,
      });

      setJobs((prev) => prev.map((j) => (j.id === jobId ? patchJob(j) : j)));
      setActiveJob((prev) => (prev && prev.id === jobId ? patchJob(prev) : prev));
      toast.success('پردازش مجدد آزمایش آغاز شد.');
      if (!stayInCurrentView) {
        setScreen(hasImages ? 'ocr' : 'ai');
      }
    } catch {
      toast.error('خطا در برقراری ارتباط با سرور.');
    }
  };

  const handleDeleteJob = async (
    jobId: string,
    stayInQueue = false
  ) => {
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        toast.error('خطا در حذف آزمایش از سرور.');
        return;
      }
      setJobs((prev) => prev.filter((j) => j.id !== jobId));
      setActiveJob((prev) => (prev?.id === jobId ? null : prev));
      toast.success('آزمایش با موفقیت حذف شد.');
      if (!stayInQueue) {
        setScreen('dashboard');
      }
    } catch {
      toast.error('امکان حذف آزمایش وجود نداشت.');
    }
  };

  const goDashboard = () => {
    setScreen('dashboard');
    void fetchJobs();
  };

  const openAddScreen = (presetCategory?: TestCategory) => {
    setAddInitialCategory(
      presetCategory ??
        (screen === 'trisomy'
          ? 'غربالگری بارداری و تریزومی'
          : selectedCategory !== 'all'
            ? selectedCategory
            : LAB_CATEGORIES[0])
    );
    setScreen('add');
  };

  const handleSidebarSelectView = (
    category: TestCategory | 'all',
    mode: FilterMode
  ) => {
    setSelectedCategory(category);
    setFilterMode(mode);
    if (screen !== 'dashboard') {
      setScreen('dashboard');
    }
  };

  const titlebarText =
    screen === 'detail' && activeJob
      ? activeJob.title
      : screen === 'dashboard' && selectedCategory !== 'all'
        ? selectedCategory
        : undefined;

  return (
    <div className="relative h-dvh overflow-hidden px-2 py-2 text-slate-900 sm:px-5 sm:py-5 lg:px-8 lg:py-7 print:h-auto print:overflow-visible">
      {/* Fixed macOS Desktop Wallpaper Backdrop */}
      <div
        className="no-print mac-wallpaper-bg pointer-events-none fixed inset-0 -z-10 overflow-hidden"
        aria-hidden="true"
      >
        {!wallpaperError && (
          <img
            src="/src/assets/images/macos_glass_wallpaper_1795096591029.jpg"
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setWallpaperError(true)}
            className="h-full w-full scale-[1.02] object-cover object-center"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-slate-950/10 via-transparent to-slate-950/15" />
      </div>

      {/* Floating macOS Desktop Application Window */}
      <div className="mac-window-shell mx-auto flex h-full max-w-[1360px] flex-col overflow-hidden rounded-[26px] lg:flex-row print:h-auto print:overflow-visible">
        <MacSidebar
          jobs={jobs}
          activeScreen={screen}
          selectedCategory={selectedCategory}
          filterMode={filterMode}
          onSelectView={handleSidebarSelectView}
          onOpenTrisomySection={() => setScreen('trisomy')}
          onOpenQueue={() => setScreen('queue')}
          onOpenSettings={() => setScreen('settings')}
          onNavigateHome={() => {
            setSelectedCategory('all');
            setFilterMode('all');
            goDashboard();
          }}
        />

        <div className="mac-main-canvas flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[26px] lg:rounded-r-none print:h-auto print:overflow-visible">
          <TopBar
            currentScreen={screen}
            titleText={titlebarText}
            activeQueueCount={activeQueueCount}
            onNavigateDashboard={goDashboard}
            onNavigateTrisomy={() => setScreen('trisomy')}
            onNavigateQueue={() => setScreen('queue')}
            onNavigateSettings={() => setScreen('settings')}
            onNavigateAdd={() => openAddScreen()}
          />

          <main className="mac-content-scroll my-1.5 mr-0 ml-2 min-h-0 flex-1 overflow-y-auto overflow-x-hidden sm:ml-3 print:m-0 print:overflow-visible">
            {screen === 'dashboard' && (
              <DashboardScreen
                jobs={jobs}
                loading={loadingJobs}
                selectedCategory={selectedCategory}
                filterMode={filterMode}
                onCategoryChange={setSelectedCategory}
                onFilterModeChange={setFilterMode}
                onAddNew={() => openAddScreen()}
                onOpenQueue={() => setScreen('queue')}
                onSelectJob={handleSelectJob}
              />
            )}

            {screen === 'trisomy' && (
              <TrisomyPregnancyScreen
                jobs={jobs}
                onAddTrisomy={() =>
                  openAddScreen('غربالگری بارداری و تریزومی')
                }
                onSelectJob={handleSelectJob}
              />
            )}

            {screen === 'queue' && (
              <ProcessingQueueScreen
                jobs={jobs}
                onOpenJob={handleSelectJob}
                onRetryJob={(id) => void handleRetryJob(id, true)}
                onDeleteJob={(id) => void handleDeleteJob(id, true)}
                onAddNew={() => openAddScreen()}
              />
            )}

            {screen === 'add' && (
              <AddLabResultScreen
                key={addInitialCategory}
                initialCategory={addInitialCategory}
                onCancel={goDashboard}
                onJobCreated={handleJobCreated}
              />
            )}

            {screen === 'ocr' && activeJob && (
              <OcrExtractionScreen
                job={activeJob}
                onBackToDashboard={goDashboard}
              />
            )}

            {screen === 'ocr_review' && activeJob && (
              <OcrReviewScreen
                job={activeJob}
                onConfirmed={(updatedJob) => {
                  setActiveJob(updatedJob);
                  setJobs((prev) =>
                    prev.map((j) => (j.id === updatedJob.id ? updatedJob : j))
                  );
                  setScreen('ai');
                }}
                onReextractOcr={(id) => void handleRetryJob(id)}
                onBackToDashboard={goDashboard}
              />
            )}

            {screen === 'ai' && activeJob && (
              <AiAnalysisScreen
                job={activeJob}
                onRetry={() => handleRetryJob(activeJob.id)}
                onEditOcr={() => setScreen('ocr_review')}
                onBackToDashboard={goDashboard}
              />
            )}

            {screen === 'detail' && activeJob && (
              <ResultDetailScreen
                job={activeJob}
                onBack={goDashboard}
                onRetry={(id) => handleRetryJob(id)}
                onEditOcr={(targetJob) => {
                  setActiveJob(targetJob);
                  setScreen('ocr_review');
                }}
                onDelete={(id) => handleDeleteJob(id)}
              />
            )}

            {screen === 'settings' && <AdminSettingsScreen />}
          </main>
        </div>
      </div>

      <Toaster
        dir="rtl"
        position="bottom-left"
        richColors
        closeButton
        toastOptions={{
          style: {
            fontFamily: 'var(--font-sans)',
            borderRadius: '14px',
            backdropFilter: 'blur(18px)',
          },
        }}
      />
    </div>
  );
}
