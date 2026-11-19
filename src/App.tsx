import { useCallback, useEffect, useState } from 'react';
import { AddLabResultScreen } from './components/AddLabResultScreen';
import { AiAnalysisScreen } from './components/AiAnalysisScreen';
import { DashboardScreen } from './components/DashboardScreen';
import { type FilterMode, MacSidebar } from './components/MacSidebar';
import { OcrExtractionScreen } from './components/OcrExtractionScreen';
import { ResultDetailScreen } from './components/ResultDetailScreen';
import { type AppScreen, TopBar } from './components/TopBar';
import { useJobSocket } from './hooks/useJobSocket';
import type {
  AnalysisJob,
  PaginatedJobsResponse,
  TestCategory,
} from './types/lab';

function screenForJob(job: AnalysisJob): AppScreen {
  if (job.status === 'done') return 'detail';
  if (job.status === 'failed') return 'ai';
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

  const activeJobId = activeJob?.id ?? null;
  const shouldListenSocket =
    Boolean(activeJobId) && (screen === 'ocr' || screen === 'ai');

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

  useJobSocket(activeJobId, shouldListenSocket, handleWsJobUpdate);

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

  const handleRetryJob = async (jobId: string) => {
    const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/retry/`, {
      method: 'POST',
    });
    if (res.ok) {
      const hasImages = (activeJob?.pages?.length ?? 0) > 0;
      setActiveJob((prev) =>
        prev && prev.id === jobId
          ? {
              ...prev,
              status: 'processing',
              stage: hasImages ? 'ocr' : 'ai_validating',
              progress: hasImages ? 10 : 60,
              error_message: null,
            }
          : prev
      );
      setScreen(hasImages ? 'ocr' : 'ai');
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setJobs((prev) => prev.filter((j) => j.id !== jobId));
      setActiveJob(null);
      setScreen('dashboard');
    }
  };

  const goDashboard = () => {
    setScreen('dashboard');
    void fetchJobs();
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
    <div className="mac-wallpaper-bg min-h-screen px-2 py-2 text-slate-900 sm:px-5 sm:py-5 lg:px-7 lg:py-6">
      {/* Floating macOS Desktop Application Window */}
      <div className="mac-window-shell mx-auto flex min-h-[calc(100vh-1rem)] max-w-[1360px] flex-col rounded-[26px] sm:min-h-[calc(100vh-2.5rem)] lg:min-h-[calc(100vh-3rem)] lg:flex-row">
        <MacSidebar
          jobs={jobs}
          selectedCategory={selectedCategory}
          filterMode={filterMode}
          onSelectView={handleSidebarSelectView}
          onNavigateHome={() => {
            setSelectedCategory('all');
            setFilterMode('all');
            goDashboard();
          }}
        />

        <div className="mac-main-canvas flex min-w-0 flex-1 flex-col rounded-[26px] lg:rounded-r-none">
          <TopBar
            currentScreen={screen}
            titleText={titlebarText}
            onNavigateDashboard={goDashboard}
            onNavigateAdd={() => setScreen('add')}
          />

          <main className="flex-1">
            {screen === 'dashboard' && (
              <DashboardScreen
                jobs={jobs}
                loading={loadingJobs}
                selectedCategory={selectedCategory}
                filterMode={filterMode}
                onCategoryChange={setSelectedCategory}
                onFilterModeChange={setFilterMode}
                onAddNew={() => setScreen('add')}
                onSelectJob={handleSelectJob}
              />
            )}

            {screen === 'add' && (
              <AddLabResultScreen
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

            {screen === 'ai' && activeJob && (
              <AiAnalysisScreen
                job={activeJob}
                onRetry={() => handleRetryJob(activeJob.id)}
                onBackToDashboard={goDashboard}
              />
            )}

            {screen === 'detail' && activeJob && (
              <ResultDetailScreen
                job={activeJob}
                onBack={goDashboard}
                onRetry={handleRetryJob}
                onDelete={handleDeleteJob}
              />
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
