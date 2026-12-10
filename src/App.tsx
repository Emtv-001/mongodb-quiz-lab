import React, { useState, useEffect, useRef, useCallback } from 'react';
import { getSiteCustomization, DEFAULT_SITE_CONFIG, setActiveAdminProfile } from './services/adminService';
import { MongoTopic, QuizMode, QuizSession } from './types';
import { createSession } from './services/quizEngine';
import { loadProgress, saveProgress, fetchDatabaseProgress, getActiveLearnerId, ProgressLoadError } from './services/storage';
import { syncProgressToAtlas, logoutLearner, saveRegisteredLearnerAccount, getRegisteredLearnerAccount } from './services/learnerService';
import { Navbar } from './components/layout/Navbar';
import { Sidebar, NavTab } from './components/layout/Sidebar';
import { SeedDataModal } from './components/common/SeedDataModal';
import { Dashboard } from './components/dashboard/Dashboard';
import { QuizController } from './components/quiz/QuizController';
import { TopicSelectorView } from './components/quiz/TopicSelectorView';
import { MockExamSelectorView } from './components/quiz/MockExamSelectorView';
import { FlashcardsView } from './components/study/FlashcardsView';
import { StudyNotesView } from './components/study/StudyNotesView';
import { AdminView } from './components/admin/AdminView';
import { ReviewView } from './components/review/ReviewView';
import { LearnerGamificationView } from './components/learner/LearnerGamificationView';
import { LearnerFeedbackView } from './components/learner/LearnerFeedbackView';
import { LearnerRegistrationPage } from './components/learner/LearnerRegistrationPage';
import { InvitationActivation } from './components/learner/InvitationActivation';
import { DEFAULT_QUESTIONS } from './data/questions';

import { QuizConfigModal } from './components/quiz/QuizConfigModal';
import { QuizSetupOptions } from './services/quizEngine';
import { EMTVLoader } from './components/common/EMTVLoader';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { recordSiteVisit } from './services/siteAnalytics';
import { registrationIntent, initialTab, accountTab, savedNavigationTab, consumeRegistrationLink, isAdminEntry } from './services/navigation';
import type { AdminUser } from './types/admin';

export function App() {
  const [activatingInvitation, setActivatingInvitation] = useState(() => /^\/activate\/?$/.test(window.location.pathname));
  const [adminUser, setAdminUser] = useState<AdminUser | null | undefined>(undefined);
  const [adminExpiry, setAdminExpiry] = useState(0);
  const [learnerExpiry, setLearnerExpiry] = useState(0);
  const sessionCheck = useRef(0);
  const signingOut = useRef(false);

  const updateAdminProfile = useCallback((user: AdminUser | null) => {
    setActiveAdminProfile(user);
    setAdminUser(user);
  }, []);

  const refreshSiteSession = useCallback(async () => {
    if (signingOut.current) return;
    const check = ++sessionCheck.current;
    try {
      const response = await fetch('/api/auth/session', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('Session verification failed');
      const data = await response.json();
      if (sessionCheck.current !== check) return;
      const admin = data.admin?.id ? data.admin as AdminUser : null;
      updateAdminProfile(admin);
      setAdminExpiry(Number(data.adminExpiresAt) || 0);
      setLearnerExpiry(Number(data.learnerExpiresAt) || 0);

      const current = getRegisteredLearnerAccount();
      if (data.learner?.id) {
        const account = current?.id === data.learner.id ? { ...current, ...data.learner } : data.learner;
        if (JSON.stringify(current) !== JSON.stringify(account)) saveRegisteredLearnerAccount(account);
      } else if (getActiveLearnerId()) {
        saveRegisteredLearnerAccount(null);
      }
      return { admin, learner: data.learner?.id ? data.learner : null };
    } catch {
      if (sessionCheck.current === check) updateAdminProfile(null);
    }
  }, [updateAdminProfile]);

  const signOut = async () => {
    signingOut.current = true;
    sessionCheck.current++;
    try {
      await logoutLearner();
    } finally {
      signingOut.current = false;
    }
  };
  const hasAdminSession = Boolean(adminUser);
  const hasSession = hasAdminSession || Boolean(learnerExpiry);
  useEffect(() => { void refreshSiteSession(); }, [refreshSiteSession]);
  useEffect(() => {
    const refresh = () => { void refreshSiteSession(); };
    const signedOut = () => {
      sessionCheck.current++;
      updateAdminProfile(null);
      setAdminExpiry(0);
      setLearnerExpiry(0);
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('site_signed_out', signedOut);
    const interval = hasSession ? window.setInterval(refresh, 30000) : undefined;
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('site_signed_out', signedOut);
      if (interval !== undefined) window.clearInterval(interval);
    };
  }, [hasSession, refreshSiteSession, updateAdminProfile]);
  useEffect(() => {
    if (!adminExpiry) return;
    const timeout = window.setTimeout(() => {
      sessionCheck.current++;
      updateAdminProfile(null);
      setAdminExpiry(0);
    }, Math.max(0, adminExpiry - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [adminExpiry, updateAdminProfile]);
  useEffect(() => {
    if (!learnerExpiry) return;
    const timeout = window.setTimeout(() => {
      sessionCheck.current++;
      saveRegisteredLearnerAccount(null);
      setLearnerExpiry(0);
    }, Math.max(0, learnerExpiry - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [learnerExpiry]);
  useEffect(recordSiteVisit, []);
  const [globalSiteConfig, setGlobalSiteConfig] = useState(DEFAULT_SITE_CONFIG);

  useEffect(() => {
    const syncConfig = () => {
      getSiteCustomization().then(setGlobalSiteConfig);
    };

    syncConfig();

    window.addEventListener('site_config_updated', syncConfig);
    window.addEventListener('site_branding_updated', syncConfig);
    window.addEventListener('focus', syncConfig);

    // Auto-poll every 12 seconds so users instantly detect maintenance without hard refresh
    const interval = setInterval(syncConfig, 12000);

    return () => {
      window.removeEventListener('site_config_updated', syncConfig);
      window.removeEventListener('site_branding_updated', syncConfig);
      window.removeEventListener('focus', syncConfig);
      clearInterval(interval);
    };
  }, []);

  // Consume entry links once; a stored referral must never force navigation.
  useEffect(() => {
    const intent = registrationIntent(window.location.search);
    if (intent.referral) localStorage.setItem('mongo_quiz_pending_referral_code', intent.referral);
    if (intent.requested) consumeRegistrationLink();
  }, []);

  const [isAppLoading, setIsAppLoading] = useState(false);
  const [appLoadingMessage, setAppLoadingMessage] = useState('Synthesizing AI Questions...');

  const [currentTab, setCurrentTab] = useState<NavTab>(() => initialTab(
    window.location.search, localStorage.getItem('mongo_quiz_last_tab'), Boolean(getActiveLearnerId()), window.location.pathname
  ));

  useEffect(() => {
    const onHistory = () => {
      const adminEntry = isAdminEntry(window.location.pathname, window.location.search);
      setCurrentTab(previous => adminEntry ? 'admin' : previous === 'admin' ? 'dashboard' : previous);
      if (adminEntry) void refreshSiteSession();
    };
    window.addEventListener('popstate', onHistory);
    return () => window.removeEventListener('popstate', onHistory);
  }, [refreshSiteSession]);


  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSeedDataOpen, setIsSeedDataOpen] = useState(false);
  const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
  const [configModalMode, setConfigModalMode] = useState<QuizMode>('practice');
  const [configModalTopic, setConfigModalTopic] = useState<MongoTopic | undefined>(undefined);
  const [activeSession, setActiveSession] = useState<QuizSession | null>(null);
  const [progressReady, setProgressReady] = useState(!getActiveLearnerId());
  const [databaseError, setDatabaseError] = useState('');
  const [signInRequired, setSignInRequired] = useState(false);
  const [requestSignIn, setRequestSignIn] = useState(false);
  const loadedProgressOwner = useRef<string | null | undefined>(undefined);
  const progressLoadSequence = useRef(0);
  const [progress, setProgress] = useState(loadProgress());

  const reloadDatabaseProgress = async () => {
    const owner = getActiveLearnerId();
    const sequence = ++progressLoadSequence.current;
    loadedProgressOwner.current = owner;
    setProgressReady(false);
    setDatabaseError('');
    setSignInRequired(false);
    try {
      await fetchDatabaseProgress();
      if (getActiveLearnerId() !== owner || sequence !== progressLoadSequence.current) return;
      setProgress(loadProgress());
      setActiveSession(loadProgress().activeSession ?? null);
      setProgressReady(true);
    } catch (error) {
      if (getActiveLearnerId() !== owner || sequence !== progressLoadSequence.current) return;
      setSignInRequired(error instanceof ProgressLoadError && error.signInRequired);
      setDatabaseError(error instanceof ProgressLoadError ? error.message : 'We could not load your saved progress. Please try again.');
    }
  };

  useEffect(() => {
    void reloadDatabaseProgress();
    const accountChanged = () => {
      if (getActiveLearnerId()) {
        consumeRegistrationLink();
        setCurrentTab(tab => accountTab(tab, true));
      }
      if (loadedProgressOwner.current !== getActiveLearnerId()) void reloadDatabaseProgress();
    };
    const saved = () => { setDatabaseError(''); setProgress(loadProgress()); };
    const loaded = () => {
      loadedProgressOwner.current = getActiveLearnerId();
      setProgress(loadProgress());
      setActiveSession(loadProgress().activeSession ?? null);
      setProgressReady(true);
      setSignInRequired(false);
      setDatabaseError('');
    };
    const failed = (event: Event) => setDatabaseError((event as CustomEvent<string>).detail);
    window.addEventListener('learner_account_updated', accountChanged);
    window.addEventListener('progress_database_saved', saved);
    window.addEventListener('progress_database_loaded', loaded);
    window.addEventListener('progress_database_error', failed);
    return () => {
      window.removeEventListener('learner_account_updated', accountChanged);
      window.removeEventListener('progress_database_saved', saved);
      window.removeEventListener('progress_database_loaded', loaded);
      window.removeEventListener('progress_database_error', failed);
    };
  }, []);

  useEffect(() => {
    localStorage.setItem('mongo_quiz_last_tab', savedNavigationTab(currentTab));
  }, [currentTab]);

  useEffect(() => {
    if (!progressReady) return;
    const snapshot = loadProgress();
    if (JSON.stringify(snapshot.activeSession ?? null) === JSON.stringify(activeSession)) return;
    snapshot.activeSession = activeSession;
    saveProgress(snapshot);
  }, [activeSession, progressReady]);
  const mainContentRef = React.useRef<HTMLElement | null>(null);

  // Reload progress when tabs or quiz completes
  useEffect(() => {
    setProgress(loadProgress());
    if (mainContentRef.current) {
      mainContentRef.current.scrollTop = 0;
    }
  }, [currentTab, activeSession]);

  const isStartingQuizRef = useRef(false);

  const handleStartQuiz = async (mode: QuizMode, topic?: MongoTopic, mockExamId?: string, extraOptions?: Partial<QuizSetupOptions>) => {
    if (!progressReady) return;
    if (globalSiteConfig.maintenanceMode && currentTab !== 'admin') {
      alert("🛠️ Scheduled Maintenance: Live quiz generation and scoring are temporarily offline while administrators perform system updates. Please check back shortly!");
      return;
    }

    if (isStartingQuizRef.current) return;
    isStartingQuizRef.current = true;

    setIsAppLoading(true);
    if (extraOptions?.useAiGeneration || mode === 'mock-test') {
      setAppLoadingMessage('Preparing assessment environment (ready in ~2s)...');
    } else {
      setAppLoadingMessage('Loading quiz environment...');
    }
    
    try {
      const session = await createSession({
        mode,
        selectedTopic: topic,
        mockExamId,
        ...extraOptions
      });
      if (session.questions.length === 0) {
        alert("No questions found matching your customized criteria! Please broaden your filters.");
        return;
      }
      setActiveSession(session);
    } finally {
      setIsAppLoading(false);
      setTimeout(() => {
        isStartingQuizRef.current = false;
      }, 500);
    }
  };

  const handleOpenConfigModal = (mode: QuizMode = 'practice', topic?: MongoTopic) => {
    setConfigModalMode(mode);
    setConfigModalTopic(topic);
    setIsConfigModalOpen(true);
  };

  const handleSelectTab = (requestedTab: NavTab) => {
    const tab = accountTab(requestedTab, Boolean(getActiveLearnerId()));
    if (activatingInvitation && tab !== 'datasets') {
      window.history.replaceState(null, '', '/');
      setActivatingInvitation(false);
    }
    if (tab === 'admin') {
      if (!isAdminEntry(window.location.pathname, window.location.search)) window.history.pushState(null, '', '/admin');
      setCurrentTab('admin');
      void refreshSiteSession();
      return;
    }
    if (tab !== 'datasets' && isAdminEntry(window.location.pathname, window.location.search)) {
      window.history.pushState(null, '', '/');
    }
    consumeRegistrationLink();
    if (tab === 'practice') {
      handleStartQuiz('practice');
    } else if (tab === 'quiz') {
      handleStartQuiz('quiz');
    } else if (tab === 'challenge') {
      handleStartQuiz('challenge');
    } else if (tab === 'mastery') {
      handleStartQuiz('mastery');
    } else if (tab === 'weak-areas') {
      handleStartQuiz('weak-areas');
    } else if (tab === 'revision') {
      handleStartQuiz('revision');
    } else if (tab === 'datasets') {
      setIsSeedDataOpen(true);
      return;
    } else {
      setActiveSession(null);
    }
    setCurrentTab(tab);
  };

  const handleRestartQuiz = async () => {
    if (!activeSession) return;
    const newSession = await createSession({
      mode: activeSession.mode,
      selectedTopic: activeSession.selectedTopic,
      mockExamId: activeSession.mockExamId,
      questionCount: activeSession.targetQuestionCount || activeSession.totalQuestions,
      useAiGeneration: Boolean(activeSession.aiGenerationOptions?.useAiGeneration)
    });
    setActiveSession(newSession);
  };

  const handleGoHome = () => {
    setActiveSession(null);
    setCurrentTab('dashboard');
  };

  const handleSiteSignIn = async () => {
    const session = await refreshSiteSession();
    if (!session?.admin && !session?.learner) return false;
    if (session.admin) {
      if (!isAdminEntry(window.location.pathname, window.location.search)) window.history.pushState(null, '', '/admin');
      setCurrentTab('admin');
    } else if (isAdminEntry(window.location.pathname, window.location.search)) {
      window.history.replaceState(null, '', '/');
      setCurrentTab('learner-hub');
    }
    return true;
  };

  const renderLearnerProfile = (directEntry = false) => (
    <LearnerGamificationView
      key={directEntry ? 'direct-entry' : 'learner-profile'}
      progress={progress}
      onGoToPractice={() => handleStartQuiz('practice')}
      onGoToMockExams={() => handleSelectTab('mock-exam-selector')}
      requestSignIn={requestSignIn}
      signInOnMount={directEntry}
      onSignInRequestHandled={() => setRequestSignIn(false)}
      onSignedIn={handleSiteSignIn}
    />
  );

  const renderContent = () => {
    if (globalSiteConfig.maintenanceMode && currentTab !== 'admin') {
      return (
        <div className="flex flex-col items-center justify-center min-h-[70vh] text-center p-8 bg-slate-900 border border-slate-800 rounded-3xl shadow-xl max-w-2xl mx-auto mt-10">
          <div className="w-24 h-24 rounded-full bg-amber-500/10 flex items-center justify-center mb-6 border border-amber-500/20">
            <span className="text-5xl">🛠️</span>
          </div>
          <h2 className="text-3xl font-black text-white mb-4 tracking-tight">Under Maintenance</h2>
          <p className="text-slate-300 text-lg leading-relaxed">
            The {globalSiteConfig.siteName} platform is currently offline for scheduled upgrades and maintenance by our administrators.
          </p>
          <p className="text-slate-400 mt-4 text-sm">
            Please check back shortly! Learner progress tracking and leaderboards are temporarily paused to prevent data loss.
          </p>
        </div>
      );
    }

    if (activeSession) {
      return (
        <QuizController
          session={activeSession}
          onOpenSeedData={() => setIsSeedDataOpen(true)}
          onGoHome={handleGoHome}
          onRestartQuiz={handleRestartQuiz}
          onSessionUpdate={setActiveSession}
        />
      );
    }


    switch (accountTab(currentTab, Boolean(getActiveLearnerId()))) {
      case 'dashboard':
        return (
          <Dashboard
            progress={progress}
            onStartQuiz={(mode, topic, mockExamId) => {
              handleStartQuiz(mode, topic, mockExamId);
            }}
            onOpenConfig={(mode, topic) => handleOpenConfigModal(mode, topic)}
            onNavigateTab={(tab) => handleSelectTab(tab)}
            onOpenSeedData={() => setIsSeedDataOpen(true)}
          />
        );

      case 'mock-exam-selector':
        return (
          <MockExamSelectorView
            bestMockScore={progress.bestMockScore}
            onSelectExam={(preset) => {
              handleStartQuiz('mock-test', undefined, preset.id, {
                useAiGeneration: true,
                questionCount: preset.questionCount
              });
            }}
          />
        );

      case 'topic-practice':
        return (
          <TopicSelectorView
            onSelectTopic={(topic) => {
              handleStartQuiz('topic-practice', topic);
            }}
          />
        );

      case 'flashcards':
        return <FlashcardsView />;

      case 'study-notes':
        return (
          <StudyNotesView
            onPracticeTopic={(topic) => {
              handleStartQuiz('topic-practice', topic);
            }}
          />
        );

      case 'review':
        return (
          <ReviewView
            questions={DEFAULT_QUESTIONS}
            attempts={{}}
            onBack={handleGoHome}
          />
        );

      case 'register':
        return (
          <LearnerRegistrationPage
            onRegistrationSuccess={() => {
              void refreshSiteSession();
              setProgress(loadProgress());
              handleSelectTab('learner-hub');
            }}
            onCancel={() => handleSelectTab('dashboard')}
            onNavigateTab={(tab) => handleSelectTab(tab)}
          />
        );

      case 'learner-hub':
        return renderLearnerProfile();

      case 'feedback':
        return <LearnerFeedbackView />;

      default:
        return (
          <Dashboard
            progress={progress}
            onStartQuiz={(mode, topic, mockExamId) => handleStartQuiz(mode, topic, mockExamId)}
            onOpenConfig={(mode, topic) => handleOpenConfigModal(mode, topic)}
            onNavigateTab={(tab) => handleSelectTab(tab)}
            onOpenSeedData={() => setIsSeedDataOpen(true)}
          />
        );
    }
  };

  return (
    <div className="h-screen h-[100dvh] max-h-screen overflow-hidden bg-slate-950 text-slate-100 flex flex-col font-sans w-full max-w-full">
      {/* Global Top Maintenance Banner */}
      {globalSiteConfig.maintenanceMode && (
        <div className="bg-gradient-to-r from-amber-500 via-amber-400 to-amber-500 text-slate-950 px-4 py-2 text-xs font-bold flex items-center justify-between shadow-lg shrink-0 z-[100] border-b border-amber-600/30">
          <div className="flex items-center space-x-2 mx-auto">
            <span className="text-base animate-bounce">🛠️</span>
            <span>
              MAINTENANCE MODE ACTIVE: Platform upgrades are currently in progress. Quiz sessions and live leaderboard scoring are temporarily paused.
            </span>
          </div>
          {hasAdminSession && currentTab === 'admin' ? (
            <span className="text-[10px] bg-slate-900 text-amber-300 px-2.5 py-0.5 rounded-full font-mono font-bold">
              Admin Access
            </span>
          ) : (
            <span className="text-[10px] bg-amber-950/20 text-slate-950 px-2 py-0.5 rounded-full font-mono uppercase">
              Read-Only
            </span>
          )}
        </div>
      )}

      {isAppLoading && <EMTVLoader message={appLoadingMessage} />}
      {databaseError && progressReady && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 bg-red-950 px-6 py-4 text-white">
        <p>{databaseError}</p>
        <button className="rounded-lg border border-red-300 px-4 py-2 font-semibold hover:bg-red-900" onClick={() => {
          void syncProgressToAtlas().catch(() => setDatabaseError('Your progress could not be saved. Keep this page open and retry.'));
        }}>Retry save</button>
      </div>}
      {/* Top Navbar */}
      <Navbar
        currentStreak={progress.currentStreak}
        bestScore={progress.bestMockScore}
        onOpenSeedData={() => setIsSeedDataOpen(true)}
        onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
        onNavigateTab={(tab) => handleSelectTab(tab)}
      />

      {/* Main Layout Container */}
      <div className="flex-1 flex max-w-7xl w-full mx-auto min-w-0 min-h-0 overflow-hidden">
        {/* Responsive Sidebar */}
        <Sidebar
          showAdminPortal={hasAdminSession}
          currentTab={currentTab}
          onSelectTab={handleSelectTab}
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
        />

        {/* Content View Area */}
        <main ref={mainContentRef} className="flex-1 h-full overflow-y-auto overscroll-contain touch-pan-y p-4 sm:p-6 lg:p-8 min-w-0 w-full max-w-full">
          <ErrorBoundary fallbackName="Main View">
            {activatingInvitation ? (
              <InvitationActivation onClose={() => {
                window.history.replaceState(null, '', '/');
                setActivatingInvitation(false);
                setCurrentTab('learner-hub');
                setRequestSignIn(true);
              }} />
            ) : currentTab === 'admin' ? (
              adminUser === undefined ? <p role="status">Checking your session…</p> :
                adminUser ? <AdminView key={adminUser.id} currentUser={adminUser} onSignOut={signOut} /> : renderLearnerProfile(true)
            ) : progressReady ? renderContent() : databaseError ? (
              <section role="alert" className="mx-auto mt-8 max-w-xl rounded-2xl border border-slate-700 bg-slate-900 p-6 sm:p-8">
                <h1 className="text-xl font-bold text-white">{signInRequired ? 'Please sign in again' : 'Your saved progress could not load'}</h1>
                <p className="mt-3 text-slate-300">{databaseError}</p>
                <p className="mt-2 text-sm text-slate-400">Your saved progress has not been changed.</p>
                <div className="mt-6 flex flex-wrap gap-3">
                  {signInRequired ? <button className="rounded-lg bg-emerald-500 px-5 py-3 font-bold text-slate-950 hover:bg-emerald-400" onClick={() => {
                    setRequestSignIn(true);
                    setCurrentTab('learner-hub');
                    setActiveSession(null);
                    // Clear only this tab's stale account marker. Do not clear another tab's cookie.
                    saveRegisteredLearnerAccount(null);
                  }}>Sign in again</button> : <>
                    <button className="rounded-lg bg-emerald-500 px-5 py-3 font-bold text-slate-950 hover:bg-emerald-400" onClick={() => void reloadDatabaseProgress()}>Try again</button>
                    <button className="rounded-lg border border-slate-600 px-5 py-3 font-semibold text-white hover:bg-slate-800" onClick={() => { void signOut().then(() => setCurrentTab('learner-hub')).catch(() => setDatabaseError('Could not sign out. Please try again.')); }}>Sign out</button>
                  </>}
                </div>
              </section>
            ) : <p role="status">Loading your saved progress…</p>}
          </ErrorBoundary>
        </main>

      </div>

      {/* Live Datasets Modal Explorer */}
      <SeedDataModal
        isOpen={isSeedDataOpen}
        onClose={() => setIsSeedDataOpen(false)}
      />

      {/* Custom Quiz Setup Modal */}
      {isConfigModalOpen && (
        <ErrorBoundary fallbackName="Quiz Configuration Modal">
          <QuizConfigModal
            isOpen={isConfigModalOpen}
            onClose={() => setIsConfigModalOpen(false)}
            mode={configModalMode}
            initialTopic={configModalTopic}
            onStartConfiguredQuiz={(config) => {
              handleStartQuiz(config.mode, config.selectedTopic, undefined, {
                questionCount: config.questionCount,
                difficulty: config.difficulty,
                level: config.level,
                useAiGeneration: config.useAiGeneration
              });
            }}
          />
        </ErrorBoundary>
      )}
    </div>
  );
}

export default App;
