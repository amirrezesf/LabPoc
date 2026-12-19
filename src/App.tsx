import { useCallback, useEffect, useMemo, useState } from 'react';
import { Toaster, toast } from 'sonner';
import { AddLabResultScreen } from './components/AddLabResultScreen';
import { AdminSettingsScreen } from './components/AdminSettingsScreen';
import { AiAnalysisScreen } from './components/AiAnalysisScreen';
import { AuthScreen } from './components/AuthScreen';
import { BillingScreen } from './components/BillingScreen';
import { DashboardScreen } from './components/DashboardScreen';
import { type FilterMode, MacSidebar } from './components/MacSidebar';
import { OcrExtractionScreen } from './components/OcrExtractionScreen';
import { OcrReviewScreen } from './components/OcrReviewScreen';
import { ProcessingQueueScreen } from './components/ProcessingQueueScreen';
import { ResultDetailScreen } from './components/ResultDetailScreen';
import { SetupWizardScreen } from './components/SetupWizardScreen';
import { SystemLogsScreen } from './components/SystemLogsScreen';
import { type AppScreen, TopBar } from './components/TopBar';
import { TrisomyPregnancyScreen } from './components/TrisomyPregnancyScreen';
import { UsersManagementScreen } from './components/UsersManagementScreen';
import { useJobSocket } from './hooks/useJobSocket';
import { useQueueSocket } from './hooks/useQueueSocket';
import {
  LAB_CATEGORIES,
  type AnalysisJob,
  type AuthStatusResponse,
  type PaginatedJobsResponse,
  type SetupStatusResponse,
  type TestCategory,
  type UserPublic,
} from './types/lab';
import {
  apiFetch,
  restoreAuthSession,
  setApiAuthToken,
  setSessionRefreshHandler,
  setUnauthorizedHandler,
} from './utils/apiClient';

function screenForJob(job: AnalysisJob): AppScreen {
  if (job.status === 'done') return 'detail';
  if (job.status === 'failed') return 'ai';
  if (job.stage === 'ocr_review') return 'ocr_review';
  if (job.stage === 'ocr' || job.stage === 'queued') return 'ocr';
  return 'ai';
}

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse>({
    operatorConfigured: true,
    operatorEnvActive: false,
    needsOperatorBootstrap: false,
  });
  const [loadingAuthStatus, setLoadingAuthStatus] = useState(true);
  const [restoringSession, setRestoringSession] = useState(true);
  const [setupStatus, setSetupStatus] = useState<SetupStatusResponse | null>(null);
  const [loadingSetupStatus, setLoadingSetupStatus] = useState(true);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserPublic | null>(null);

  const [screen, setScreen] = useState<AppScreen>('dashboard');
  const [jobs, setJobs] = useState<AnalysisJob[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [activeJob, setActiveJob] = useState<AnalysisJob | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<TestCategory | 'all'>('all');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [addInitialCategory, setAddInitialCategory] = useState<TestCategory>(
    LAB_CATEGORIES[0]
  );
  const [wallpaperError, setWallpaperError] = useState(false);

  const loadAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status/', {
        credentials: 'include',
      });
      if (res.ok) {
        const data = (await res.json()) as AuthStatusResponse;
        setAuthStatus(data);
      }
    } finally {
      setLoadingAuthStatus(false);
    }
  }, []);

  const loadSetupStatus = useCallback(async (tokenOverride?: string | null) => {
    try {
      const headers: Record<string, string> = {};
      if (tokenOverride) {
        headers.Authorization = `Bearer ${tokenOverride}`;
      }
      const res = await fetch('/api/setup/status/', {
        credentials: 'include',
        headers,
      });
      if (res.ok) {
        const data = (await res.json()) as SetupStatusResponse;
        setSetupStatus(data);
      }
    } catch {
      // Keep previous status on transient error
    } finally {
      setLoadingSetupStatus(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const initAuth = async () => {
      try {
        const [, session] = await Promise.all([
          loadAuthStatus(),
          restoreAuthSession(),
        ]);
        if (active && session) {
          setApiAuthToken(session.token);
          setAuthToken(session.token);
          setCurrentUser(session.user);
          await loadSetupStatus(session.token);
        } else if (active) {
          await loadSetupStatus(null);
        }
      } finally {
        if (active) {
          setRestoringSession(false);
        }
      }
    };
    void initAuth();
    return () => {
      active = false;
    };
  }, [loadAuthStatus, loadSetupStatus]);

  const clearSession = useCallback((showMessage = false) => {
    setApiAuthToken(null);
    setAuthToken(null);
    setCurrentUser(null);
    setJobs([]);
    setActiveJob(null);
    setScreen('dashboard');
    if (showMessage) {
      toast.error('نشست کاربری شما منقضی شد. لطفاً دوباره وارد شوید.');
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession(true);
    });
    setSessionRefreshHandler((session) => {
      setAuthToken(session.token);
      setCurrentUser(session.user);
    });
    return () => {
      setUnauthorizedHandler(null);
      setSessionRefreshHandler(null);
    };
  }, [clearSession]);

  const handleAuthenticated = useCallback(
    (token: string, user: UserPublic) => {
      setApiAuthToken(token);
      setAuthToken(token);
      setCurrentUser(user);
      setScreen('dashboard');
      void loadSetupStatus(token);
    },
    [loadSetupStatus]
  );

  const handleLogout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout/', { method: 'POST' });
    } catch {
      // Ignore network failure on logout
    }
    clearSession(false);
    void loadAuthStatus();
    toast.success('از حساب کاربری خارج شدید.');
  }, [clearSession, loadAuthStatus]);

  const fetchJobs = useCallback(async () => {
    if (!authToken) return;
    setLoadingJobs(true);
    try {
      const res = await apiFetch('/api/jobs/?page=1&page_size=50');
      if (!res.ok) return;
      const data = (await res.json()) as PaginatedJobsResponse;
      setJobs(data.results || []);
    } finally {
      setLoadingJobs(false);
    }
  }, [authToken]);

  useEffect(() => {
    if (authToken && currentUser) {
      void fetchJobs();
    }
  }, [authToken, currentUser, fetchJobs]);

  // Enforce role-restricted screens cleanly in UI as well as server
  useEffect(() => {
    if (!currentUser) return;
    if (
      currentUser.role !== 'operator' &&
      (screen === 'settings' || screen === 'users' || screen === 'setup' || screen === 'logs')
    ) {
      setScreen('dashboard');
    }
  }, [currentUser, screen]);

  const activeQueueCount = useMemo(
    () =>
      jobs.filter((j) => j.status === 'pending' || j.status === 'processing')
        .length,
    [jobs]
  );

  const activeJobId = activeJob?.id ?? null;
  const shouldListenJobSocket =
    Boolean(authToken) &&
    Boolean(activeJobId) &&
    (screen === 'ocr' || screen === 'ocr_review' || screen === 'ai');

  const shouldListenQueueSocket =
    Boolean(authToken) && (screen === 'queue' || activeQueueCount > 0);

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
      if (screen === 'ocr_review') return prev;
      return snapshotJobs.find((j) => j.id === prev.id) ?? prev;
    });
  }, [screen]);

  const handleQueueJobEvent = useCallback((updatedJob: AnalysisJob) => {
    setJobs((prev) => {
      const exists = prev.some((j) => j.id === updatedJob.id);
      if (exists) {
        return prev.map((j) => (j.id === updatedJob.id ? updatedJob : j));
      }
      return [updatedJob, ...prev];
    });
    setActiveJob((prev) => {
      if (!prev || prev.id !== updatedJob.id) return prev;
      if (screen === 'ocr_review' && updatedJob.stage === 'ocr_review') return prev;
      return updatedJob;
    });
  }, [screen]);

  useJobSocket(activeJobId, shouldListenJobSocket, authToken, handleWsJobUpdate);
  useQueueSocket(
    shouldListenQueueSocket,
    authToken,
    handleQueueSnapshot,
    handleQueueJobEvent
  );

  // HTTP polling fallback for active job (guarantees completion/failure updates even if WS disconnects or runs behind WSGI)
  useEffect(() => {
    if (
      !authToken ||
      !activeJobId ||
      (screen !== 'ocr' && screen !== 'ai') ||
      activeJob?.status === 'done' ||
      activeJob?.status === 'failed'
    ) {
      return;
    }

    let cancelled = false;
    const pollActiveJob = async () => {
      try {
        const res = await apiFetch(
          `/api/jobs/${encodeURIComponent(activeJobId)}/`
        );
        if (!res.ok || cancelled) return;
        const fresh = (await res.json()) as AnalysisJob;
        if (!cancelled) {
          handleWsJobUpdate(fresh);
        }
      } catch {
        // Ignore transient network errors; next poll will retry
      }
    };

    const timer = window.setInterval(() => {
      void pollActiveJob();
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authToken, activeJobId, activeJob?.status, screen, handleWsJobUpdate]);

  // Silent queue polling fallback when queue screen is open or jobs are actively running
  useEffect(() => {
    if (!authToken || !currentUser || (screen !== 'queue' && activeQueueCount === 0)) {
      return;
    }

    let cancelled = false;
    const pollQueue = async () => {
      try {
        const res = await apiFetch('/api/jobs/?page=1&page_size=50');
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as PaginatedJobsResponse;
        if (!cancelled && Array.isArray(data.results)) {
          handleQueueSnapshot(data.results);
        }
      } catch {
        // Ignore transient errors
      }
    };

    const timer = window.setInterval(() => {
      void pollQueue();
    }, 4000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authToken, currentUser, screen, activeQueueCount, handleQueueSnapshot]);

  const handleSelectJob = async (job: AnalysisJob) => {
    setActiveJob(job);
    setScreen(screenForJob(job));
    try {
      const res = await apiFetch(`/api/jobs/${encodeURIComponent(job.id)}/`);
      if (res.ok) {
        const fresh = (await res.json()) as AnalysisJob;
        setActiveJob(fresh);
        setScreen(screenForJob(fresh));
      }
    } catch {
      // Keep optimistic job view
    }
  };

  const handleJobCreated = async (jobId: string, updatedUser?: UserPublic) => {
    if (updatedUser) {
      setCurrentUser(updatedUser);
    }
    try {
      const res = await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}/`);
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
      const res = await apiFetch(
        `/api/jobs/${encodeURIComponent(jobId)}/retry/`,
        { method: 'POST' }
      );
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
      const res = await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}/`, {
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
    if (currentUser && !currentUser.canAnalyze) {
      toast.info('برای ثبت آزمایش جدید، ابتدا یکی از طرح‌های تحلیل را انتخاب کنید.');
      setScreen('billing');
      return;
    }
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
        {loadingAuthStatus || restoringSession || loadingSetupStatus ? (
          <div className="mac-main-canvas flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto rounded-[26px]">
            <div className="flex flex-1 items-center justify-center p-8 text-sm font-medium text-slate-600">
              در حال آماده‌سازی سامانه...
            </div>
          </div>
        ) : setupStatus && !setupStatus.setupCompleted ? (
          <div className="mac-main-canvas flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto rounded-[26px]">
            {currentUser && currentUser.role !== 'operator' ? (
              <div className="mx-auto flex max-w-md flex-1 flex-col items-center justify-center px-6 py-12 text-center">
                <h1 className="text-lg font-bold text-slate-900">
                  سرور در حال راه‌اندازی است
                </h1>
                <p className="mt-2 text-xs leading-relaxed text-slate-600">
                  اپراتور کلینیک هنوز پیکربندی اولیه و آماده‌سازی مدل استخراج متن را تکمیل نکرده است. لطفاً دقایقی دیگر دوباره بررسی کنید.
                </p>
                <div className="mt-5 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void loadSetupStatus(authToken)}
                    className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    بررسی مجدد
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    خروج
                  </button>
                </div>
              </div>
            ) : (
              <SetupWizardScreen
                user={currentUser}
                authStatus={authStatus}
                initialSetupStatus={setupStatus}
                mode="onboarding"
                onOperatorAuthenticated={async (token, nextUser) => {
                  setApiAuthToken(token);
                  setAuthToken(token);
                  setCurrentUser(nextUser);
                  await loadSetupStatus(token);
                }}
                onRefreshAuthStatus={loadAuthStatus}
                onLogout={() => void handleLogout()}
                onCompleted={(updatedSettings) => {
                  setSetupStatus((prev) =>
                    prev
                      ? {
                          ...prev,
                          setupCompleted: true,
                          setupCompletedAt:
                            updatedSettings.setupCompletedAt ??
                            new Date().toISOString(),
                          ocrEngine: updatedSettings.ocrEngine,
                          localOcrEngine: updatedSettings.localOcrEngine,
                        }
                      : prev
                  );
                  setScreen('dashboard');
                  void loadSetupStatus(authToken);
                }}
              />
            )}
          </div>
        ) : !currentUser ? (
          <div className="mac-main-canvas flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto rounded-[26px]">
            <AuthScreen
              authStatus={authStatus}
              onAuthenticated={handleAuthenticated}
              onRefreshStatus={loadAuthStatus}
            />
          </div>
        ) : (
          <>
            <MacSidebar
              user={currentUser}
              jobs={jobs}
              activeScreen={screen}
              selectedCategory={selectedCategory}
              filterMode={filterMode}
              onSelectView={handleSidebarSelectView}
              onOpenTrisomySection={() => setScreen('trisomy')}
              onOpenQueue={() => setScreen('queue')}
              onOpenBilling={() => setScreen('billing')}
              onOpenUsers={() => setScreen('users')}
              onOpenSettings={() => setScreen('settings')}
              onOpenLogs={() => setScreen('logs')}
              onNavigateHome={() => {
                setSelectedCategory('all');
                setFilterMode('all');
                goDashboard();
              }}
              onLogout={() => void handleLogout()}
            />

            <div className="mac-main-canvas flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[26px] lg:rounded-r-none print:h-auto print:overflow-visible">
              <TopBar
                user={currentUser}
                currentScreen={screen}
                titleText={titlebarText}
                activeQueueCount={activeQueueCount}
                onNavigateDashboard={goDashboard}
                onNavigateTrisomy={() => setScreen('trisomy')}
                onNavigateQueue={() => setScreen('queue')}
                onNavigateBilling={() => setScreen('billing')}
                onNavigateUsers={() => setScreen('users')}
                onNavigateSettings={() => setScreen('settings')}
                onNavigateLogs={() => setScreen('logs')}
                onNavigateAdd={() => openAddScreen()}
                onLogout={() => void handleLogout()}
              />

              <main className="mac-content-scroll my-1.5 mr-0 ml-2 min-h-0 flex-1 overflow-y-auto overflow-x-hidden sm:ml-3 print:m-0 print:overflow-visible">
                {screen === 'dashboard' && (
                  <DashboardScreen
                    isOperator={currentUser.role === 'operator'}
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
                    isOperator={currentUser.role === 'operator'}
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
                    user={currentUser}
                    initialCategory={addInitialCategory}
                    onCancel={goDashboard}
                    onJobCreated={handleJobCreated}
                    onOpenBilling={() => setScreen('billing')}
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
                    onDraftSaved={(updatedJob) => {
                      setActiveJob(updatedJob);
                      setJobs((prev) =>
                        prev.map((j) => (j.id === updatedJob.id ? updatedJob : j))
                      );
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

                {screen === 'billing' && (
                  <BillingScreen
                    user={currentUser}
                    onUserUpdated={setCurrentUser}
                    onGoAddTest={() => openAddScreen()}
                  />
                )}

                {screen === 'users' && currentUser.role === 'operator' && (
                  <UsersManagementScreen />
                )}

                {screen === 'settings' && currentUser.role === 'operator' && (
                  <AdminSettingsScreen
                    onOpenSetupWizard={() => setScreen('setup')}
                  />
                )}

                {screen === 'setup' && currentUser.role === 'operator' && (
                  <SetupWizardScreen
                    user={currentUser}
                    initialSetupStatus={setupStatus}
                    mode="reconfigure"
                    onCancel={() => setScreen('settings')}
                    onCompleted={(updatedSettings) => {
                      setSetupStatus((prev) =>
                        prev
                          ? {
                              ...prev,
                              setupCompleted: true,
                              setupCompletedAt:
                                updatedSettings.setupCompletedAt ??
                                new Date().toISOString(),
                              ocrEngine: updatedSettings.ocrEngine,
                              localOcrEngine: updatedSettings.localOcrEngine,
                            }
                          : prev
                      );
                      setScreen('settings');
                      void loadSetupStatus(authToken);
                    }}
                  />
                )}

                {screen === 'logs' && currentUser.role === 'operator' && (
                  <SystemLogsScreen />
                )}
              </main>
            </div>
          </>
        )}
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
