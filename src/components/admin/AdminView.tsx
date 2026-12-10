import React, { useState, useEffect } from 'react';
import { AdminUser } from '../../types/admin';
import { GlobalNotificationPopup } from '../common/GlobalNotificationPopup';
import {
  getSiteCustomization,
  DEFAULT_SITE_CONFIG,
  getDeletionStatements,
  deleteSubAdmin,
  isMasterAccount
} from '../../services/adminService';
import { AdminDashboardOverview } from './AdminDashboardOverview';
import { AdminBrandingConfig } from './AdminBrandingConfig';
import { AdminDatabaseManager } from './AdminDatabaseManager';
import { AdminUserTracker } from './AdminUserTracker';
import { AdminManagementRBAC } from './AdminManagementRBAC';
import { AdminShareHub } from './AdminShareHub';
import { AdminSiteAnalytics } from './AdminSiteAnalytics';
import { AdminSecuritySettings } from './AdminSecuritySettings';
import { AdminBroadcasts } from './AdminBroadcasts';
import { AdminFeedbackView } from './AdminFeedbackView';
import { AdminStatementsBoard } from './AdminStatementsBoard';
import { AdminAiQuestionStudioModal } from './AdminAiQuestionStudioModal';
import { DEFAULT_QUESTIONS } from '../../data/questions';
import { ALL_TOPICS } from '../../services/storage';
import { DifficultyLevel, MongoTopic, Question, QuestionType, CurriculumLevel } from '../../types';
import { loadCustomQuestions, saveCustomQuestions, sanitizeQuestion } from '../../services/storage';
import { getFeedbackEntries } from '../../services/feedbackService';
import { ErrorBoundary } from '../common/ErrorBoundary';

import {
  LayoutDashboard,
  Palette,
  Database,
  FileCode,
  Users,
  ShieldCheck,
  Share2,
  Lock,
  LogOut,
  KeyRound,
  Plus,
  Trash2,
  Download,
  Upload,
  Search,
  Check,
  AlertCircle,
  Mail,
  Smartphone,
  ShieldAlert,
  Clock,
  RefreshCw,
  MessageSquare,
  X,
  FileText,
  Radio,
  Sparkles,
  Eye,
  Copy
} from 'lucide-react';

type AdminTab =
  | 'overview'
  | 'branding'
  | 'databases'
  | 'questions'
  | 'users'
  | 'admins'
  | 'share'
  | 'security'
  | 'feedback'
  | 'statements'
  | 'broadcasts';

interface AdminViewProps {
  currentUser: AdminUser;
  onSignOut: () => Promise<void>;
}

export const AdminView: React.FC<AdminViewProps> = ({ currentUser, onSignOut }) => {
  const [authError, setAuthError] = useState<string | null>(null);
  const [currentAdminTab, setCurrentAdminTab] = useState<AdminTab>(() => {
    return (localStorage.getItem('mongo_quiz_admin_last_tab') as AdminTab) || 'overview';
  });

  useEffect(() => {
    localStorage.setItem('mongo_quiz_admin_last_tab', currentAdminTab);
  }, [currentAdminTab]);

  const TAB_PERMISSIONS: Partial<Record<AdminTab, keyof AdminUser['permissions']>> = {
    branding: 'canEditBranding',
    databases: 'canManageDatabases',
    questions: 'canManageQuestions',
    users: 'canViewLearnerData',
    admins: 'canManageSubAdmins',
    share: 'canExportData',
    security: 'canResetSystem'
  };

  const canAccessTab = (tab: AdminTab): boolean => {
    if (!currentUser) return false;
    if (currentUser.role === 'super-admin' || currentUser.role === 'super_admin') return true;
    if (tab === 'statements' || tab === 'broadcasts') return false;
    const perm = TAB_PERMISSIONS[tab];
    return !perm || Boolean(currentUser.permissions?.[perm]);
  };

  // If the active tab becomes forbidden (e.g. after a role change), fall back to overview
  useEffect(() => {
    if (currentUser && !canAccessTab(currentAdminTab)) {
      setCurrentAdminTab('overview');
    }
  }, [currentUser, currentAdminTab]);

  // Question Management state
  const [customQuestions, setCustomQuestions] = useState<Question[]>([]);
  const [questionBankError, setQuestionBankError] = useState('');
  useEffect(() => {
    let active = true;
    const refresh = () => loadCustomQuestions().then(questions => {
      if (active) { setCustomQuestions(questions); setQuestionBankError(''); }
    }).catch(() => { if (active) setQuestionBankError('Question bank could not refresh. Counts may be out of date.'); });
    void refresh();
    const timer = setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    window.addEventListener('question_bank_updated', refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', refresh); window.removeEventListener('question_bank_updated', refresh); };
  }, []);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedTopic, setSelectedTopic] = useState<string>('All');
  const [showAddForm, setShowAddForm] = useState(false);
  const [showAiStudioModal, setShowAiStudioModal] = useState(false);
  const [importedStatus, setImportedStatus] = useState<string | null>(null);
  const [inspectingQuestion, setInspectingQuestion] = useState<Question | null>(null);
  const [copiedQuestionCode, setCopiedQuestionCode] = useState(false);

  // Form fields for new question
  const [newTopic, setNewTopic] = useState<MongoTopic>('CRUD Operations');
  const [newLevel, setNewLevel] = useState<CurriculumLevel>(3);
  const [newDifficulty, setNewDifficulty] = useState<DifficultyLevel>('Medium');
  const [newType, setNewType] = useState<QuestionType>('write-command');
  const [newTitle, setNewTitle] = useState('');
  const [newScenario, setNewScenario] = useState('');
  const [newDataset, setNewDataset] = useState('GptData02');
  const [newExpectedCommand, setNewExpectedCommand] = useState('');
  const [newOptionsText, setNewOptionsText] = useState('Option A\nOption B\nOption C\nOption D');
  const [newCorrectOptionIndex, setNewCorrectOptionIndex] = useState(0);
  const [newExplanation, setNewExplanation] = useState('');
  const [newMisconception, setNewMisconception] = useState('');
  const [newConceptFocus, setNewConceptFocus] = useState('');
  const [newPoints, setNewPoints] = useState(10);

  const [siteConfig, setSiteConfig] = useState(DEFAULT_SITE_CONFIG);
  useEffect(() => {
    getSiteCustomization().then(setSiteConfig);
  }, []);
  const allQuestions = [...new Map([...DEFAULT_QUESTIONS, ...customQuestions].map(q => [q.id, q])).values()];

  const [unreadFeedbackCount, setUnreadFeedbackCount] = useState(0);
  const [unreadStatementsCount, setUnreadStatementsCount] = useState(0);

  useEffect(() => {
    const fetchCounts = async () => {
      if (currentUser?.role === 'super-admin' || currentUser?.role === 'super_admin') {
        const feedbacks = await getFeedbackEntries();
        const totalFeedbacks = feedbacks.length;
        const lastSeenFBCount = Number(localStorage.getItem('mongo_quiz_last_seen_feedback_count') || '0');
        
        if (currentAdminTab === 'feedback') {
          localStorage.setItem('mongo_quiz_last_seen_feedback_count', totalFeedbacks.toString());
          setUnreadFeedbackCount(0);
        } else {
          setUnreadFeedbackCount(Math.max(0, totalFeedbacks - lastSeenFBCount));
        }

        const statements = await getDeletionStatements();
        const totalStatements = statements.length;
        const lastSeenStatementsCount = Number(localStorage.getItem('mongo_quiz_last_seen_statements_count') || '0');

        if (currentAdminTab === 'statements') {
          localStorage.setItem('mongo_quiz_last_seen_statements_count', totalStatements.toString());
          setUnreadStatementsCount(0);
        } else {
          setUnreadStatementsCount(Math.max(0, totalStatements - lastSeenStatementsCount));
        }
      }
    };
    fetchCounts();
  }, [currentAdminTab, currentUser]);

  const handleLogout = async () => {
    try {
      await onSignOut();
      setAuthError(null);
    } catch {
      setAuthError("We could not sign you out. Check your connection and try again.");
    }
  };

  const handleSelfDelete = async () => {
    if (!currentUser) return;
    if (isMasterAccount(currentUser) || currentUser.role === 'super_admin' || currentUser.role === 'super-admin') {
      alert("Super Admin accounts cannot be deleted.");
      return;
    }
    
    if (window.confirm("Are you absolutely sure you want to permanently delete your administrator account? This action cannot be undone.")) {
      const res = await deleteSubAdmin(currentUser.id, currentUser.username, 'self-resignation', 'Administrator chose to delete account.');
      if (res.success) {
        alert("Your account has been successfully deleted.");
        handleLogout();
      } else {
        alert(res.message);
      }
    }
  };

  // --- UNLOCKED INSTRUCTOR PORTAL NAVIGATION ---

  const allAdminNavTabs: { id: AdminTab; label: string; icon: React.FC<{ className?: string }>; badge?: string; perm?: keyof AdminUser['permissions'] }[] = [
    { id: 'overview', label: 'Overview & Telemetry', icon: LayoutDashboard },
    { id: 'branding', label: 'Branding & Tabs', icon: Palette, perm: 'canEditBranding' },
    { id: 'databases', label: 'Multi-Database Manager', icon: Database, perm: 'canManageDatabases' },
    { id: 'questions', label: 'Question Bank', icon: FileCode, badge: `${allQuestions.length}`, perm: 'canManageQuestions' },
    { id: 'users', label: 'Learner Cohort', icon: Users, perm: 'canViewLearnerData' },
    { id: 'admins', label: 'Admin Governance (RBAC)', icon: ShieldCheck, perm: 'canManageSubAdmins' },
    { id: 'share', label: 'Share & Export Hub', icon: Share2, perm: 'canExportData' },
    { id: 'feedback', label: 'Learner Feedback', icon: MessageSquare, badge: (currentUser.role === 'super-admin' || currentUser.role === 'super_admin') && unreadFeedbackCount > 0 ? `${unreadFeedbackCount} New` : undefined },
    { id: 'security', label: 'Security & Audit Logs', icon: Lock, perm: 'canResetSystem' },
    { id: 'statements', label: 'Statements Board', icon: FileText, badge: (currentUser.role === 'super-admin' || currentUser.role === 'super_admin') && unreadStatementsCount > 0 ? `${unreadStatementsCount} New` : undefined },
    { id: 'broadcasts', label: 'Broadcasts', icon: Radio }
  ];
  const adminNavTabs = allAdminNavTabs.filter(t => canAccessTab(t.id));

  const handleCreateQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newExplanation.trim()) return;

    const created: Question = {
      id: 'custom_' + Date.now(),
      topic: newTopic,
      level: Number(newLevel) as CurriculumLevel,
      difficulty: newDifficulty,
      type: newType,
      title: newTitle.trim(),
      scenario: newScenario.trim() || undefined,
      datasetName: newDataset,
      expectedCommand: ['write-command', 'fix-query'].includes(newType) ? newExpectedCommand.trim() : undefined,
      options: ['multiple-choice', 'predict-output', 'find-error', 'scenario', 'multiple-select', 'true-false'].includes(newType)
        ? newOptionsText.split('\n').map(s => s.trim()).filter(Boolean)
        : undefined,
      correctOptionIndex: ['multiple-choice', 'predict-output', 'find-error', 'scenario', 'true-false'].includes(newType)
        ? Number(newCorrectOptionIndex)
        : undefined,
      correctOptionIndices: newType === 'multiple-select' ? [Number(newCorrectOptionIndex)] : undefined,
      explanation: newExplanation.trim(),
      misconception: newMisconception.trim() || undefined,
      conceptFocus: newConceptFocus.trim() || newTopic,
      points: Number(newPoints) || 10
    };

    try {
      await saveCustomQuestions([created]);
      setCustomQuestions(await loadCustomQuestions());
    } catch { setQuestionBankError('Question was not saved to the database. Please retry.'); return; }
    setShowAddForm(false);
    setNewTitle('');
    setNewScenario('');
    setNewExpectedCommand('');
    setNewExplanation('');
  };

  const handleDeleteQuestion = async (id: string) => {
    if (!String(id || '').startsWith('custom_') && !String(id || '').startsWith('ai_')) {
      alert("System built-in questions cannot be deleted. Only custom questions can be removed.");
      return;
    }
    try {
      const res = await fetch('/api/questions?id=' + encodeURIComponent(id), { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error();
      setCustomQuestions(await loadCustomQuestions());
    } catch { setQuestionBankError('Question could not be deleted. Please retry.'); }
  };

  const handleExportJson = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(allQuestions, null, 2));
    const dl = document.createElement('a');
    dl.setAttribute('href', dataStr);
    dl.setAttribute('download', 'mongodb_quiz_questions_bank.json');
    document.body.appendChild(dl);
    dl.click();
    dl.remove();
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(item => item && (item.title || item.scenario) && item.topic);
          const sanitizedValid = valid.map((item, idx) => sanitizeQuestion(item, idx));
          await saveCustomQuestions(sanitizedValid);
          setCustomQuestions(await loadCustomQuestions());
          setImportedStatus(`Imported ${valid.length} questions successfully!`);
          setTimeout(() => setImportedStatus(null), 3000);
        }
      } catch {
        setQuestionBankError('Import failed. Check the JSON file and database connection, then retry.');
      }
    };
    reader.readAsText(file);
  };

  const filteredQuestions = allQuestions.filter((q) => {
    if (!q) return false;
    const matchesTopic = selectedTopic === 'All' || q.topic === selectedTopic;
    const term = (searchTerm || '').toLowerCase();
    const titleStr = typeof q.title === 'string' ? q.title.toLowerCase() : String(q.title || '').toLowerCase();
    const scenarioStr = typeof q.scenario === 'string' ? q.scenario.toLowerCase() : String(q.scenario || '').toLowerCase();
    const cmdStr = typeof q.expectedCommand === 'string' ? q.expectedCommand.toLowerCase() : String(q.expectedCommand || '').toLowerCase();
    return matchesTopic && (
      titleStr.includes(term) ||
      scenarioStr.includes(term) ||
      cmdStr.includes(term)
    );
  });

  return (
    <div className="max-w-6xl mx-auto space-y-6 py-4 px-2 sm:px-4 animate-fadeIn">
      {/* Top Admin Identity Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-600 to-emerald-400 flex items-center justify-center font-black text-slate-950 shadow-md">
            AD
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <span className="font-extrabold text-sm text-white">{currentUser.displayName}</span>
              <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                {currentUser.role}
              </span>
            </div>
            <span className="text-xs text-slate-400 font-mono">{currentUser.email} • {siteConfig.siteName}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-end sm:self-center">
          {!isMasterAccount(currentUser) && currentUser.role !== 'super_admin' && currentUser.role !== 'super-admin' && (
            <button
              onClick={handleSelfDelete}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 transition-colors"
              title="Delete Administrator Account"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Account</span>
            </button>
          )}
          <button
            onClick={handleLogout}
            className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-red-500/20 text-slate-300 hover:text-red-400 border border-slate-700 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Lock & Logout</span>
          </button>
        </div>
      </div>

      {authError && <p role="alert" className="text-sm text-red-400">{authError}</p>}
      {/* Admin Module Tabs Switcher */}
      <div className="sticky top-0 z-30 bg-slate-950/95 backdrop-blur-md py-2.5 border-b border-slate-800 -mx-2 sm:-mx-4 px-2 sm:px-4 flex items-center space-x-2 overflow-x-auto scrollbar-none shadow-md overscroll-contain touch-pan-x">
        {adminNavTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = currentAdminTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setCurrentAdminTab(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center space-x-2 ${
                isActive
                  ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
                  : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800 hover:bg-slate-800/60'
              }`}
            >
              <Icon className={`w-4 h-4 ${isActive ? 'text-slate-950' : 'text-emerald-400'}`} />
              <span>{tab.label}</span>
              {tab.badge && (
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${isActive ? 'bg-slate-950 text-emerald-400' : 'bg-slate-800 text-slate-400'}`}>
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Render Active Admin Submodule */}
      {canAccessTab(currentAdminTab) && currentAdminTab === 'overview' && (
        <>
          {canAccessTab('users') && <AdminSiteAnalytics />}
          <AdminDashboardOverview onNavigateTab={(tab) => setCurrentAdminTab(tab as AdminTab)} />
        </>
      )}

      {canAccessTab(currentAdminTab) && currentAdminTab === 'branding' && (
        <AdminBrandingConfig currentAdminUsername={currentUser.username} />
      )}

      {canAccessTab(currentAdminTab) && currentAdminTab === 'databases' && (
        <AdminDatabaseManager currentAdminUsername={currentUser.username} />
      )}

      {canAccessTab(currentAdminTab) && currentAdminTab === 'users' && (
        <AdminUserTracker />
      )}

      {canAccessTab(currentAdminTab) && currentAdminTab === 'admins' && (
        <AdminManagementRBAC currentAdmin={currentUser} />
      )}

      {canAccessTab(currentAdminTab) && currentAdminTab === 'share' && (
        <AdminShareHub />
      )}

      {canAccessTab(currentAdminTab) && currentAdminTab === 'security' && (
        <AdminSecuritySettings currentUser={currentUser} />
      )}

      {canAccessTab(currentAdminTab) && currentAdminTab === 'feedback' && (
        <AdminFeedbackView isSuperAdmin={currentUser.role === 'super-admin' || currentUser.role === 'super_admin'} />
      )}

      {canAccessTab(currentAdminTab) && currentAdminTab === 'statements' && (
        <AdminStatementsBoard currentAdmin={currentUser} />
      )}

      {canAccessTab(currentAdminTab) && currentAdminTab === 'broadcasts' && (
        <AdminBroadcasts />
      )}

      
        {/* AI Question Studio Modal */}
        <AdminAiQuestionStudioModal
          isOpen={showAiStudioModal}
          onClose={() => setShowAiStudioModal(false)}
          currentAdminUsername={currentUser.username}
          onQuestionsSaved={() => {
            loadCustomQuestions().then(setCustomQuestions).catch(() => setQuestionBankError('Could not refresh the saved question bank.'));
            setImportedStatus("Successfully added synthesized questions to the Question Bank!");
            setTimeout(() => setImportedStatus(null), 4000);
          }}
        />

        {/* Question Bank Directory */}
      {canAccessTab(currentAdminTab) && currentAdminTab === 'questions' && (
        <ErrorBoundary fallbackName="Question Bank">
          <div className="space-y-6 animate-fadeIn">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center space-x-2 text-emerald-400 text-xs font-bold uppercase tracking-wider mb-1">
                <FileCode className="w-4 h-4" />
                <span>Question Bank & Curriculum Editor</span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-white">
                Practical Question Authoring & Directory
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {customQuestions.length} database questions · {DEFAULT_QUESTIONS.length} built-in curriculum questions · {allQuestions.length} unique total.
              </p>
              {questionBankError && <p role="alert" className="text-red-400 text-sm">{questionBankError}</p>}
            </div>

            
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAiStudioModal(true)}
                  className="flex items-center space-x-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-purple-500 to-indigo-600 hover:from-purple-400 hover:to-indigo-500 text-white shadow-md shadow-purple-500/20 transition-all duration-300 hover:scale-[1.02] active:scale-95"
                >
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  <span>AI Question Synthesizer</span>
                </button>
              <button
                onClick={() => setShowAddForm(!showAddForm)}
                className="flex items-center space-x-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-md shadow-emerald-500/20 transition-all duration-300 hover:scale-[1.02] active:scale-95 hover:shadow-emerald-500/40 relative overflow-hidden"
              >
                <Plus className="w-4 h-4" />
                <span>{showAddForm ? 'Cancel Form' : 'New Question'}</span>
              </button>
              <button
                onClick={handleExportJson}
                className="flex items-center space-x-1 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export JSON</span>
              </button>
              <label className="flex items-center space-x-1 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Import JSON</span>
                <input type="file" accept=".json" onChange={handleImportJson} className="hidden" />
              </label>
            </div>
          </div>

          {importedStatus && (
            <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs rounded-xl flex items-center space-x-2">
              <Check className="w-4 h-4" />
              <span>{importedStatus}</span>
            </div>
          )}

          {/* Modal: Author New Question */}
          {showAddForm && (
            <div 
              onClick={() => setShowAddForm(false)}
              className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-fadeIn"
            >
              <div 
                onClick={(e) => e.stopPropagation()}
                className="bg-slate-900 border border-emerald-500/30 rounded-3xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
              >
                {/* Modal Header */}
                <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-900/90">
                  <div className="flex items-center space-x-2.5">
                    <div className="p-2 bg-emerald-500/10 text-emerald-400 rounded-xl border border-emerald-500/20">
                      <FileCode className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-white">Author Practical Assessment Question</h3>
                      <p className="text-[11px] text-slate-400">Design custom exercises across curriculum topics and Levels 1–9</p>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowAddForm(false)}
                    className="p-2 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Modal Body */}
                <form onSubmit={handleCreateQuestion} className="p-6 overflow-y-auto space-y-4 text-xs flex-1">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">Topic</label>
                      <select
                        value={newTopic}
                        onChange={(e) => setNewTopic(e.target.value as MongoTopic)}
                        className="w-full bg-slate-950 border border-slate-700 text-white rounded-xl p-2.5 focus:border-emerald-500 focus:outline-none"
                      >
                        {ALL_TOPICS.map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">Level (1 to 9)</label>
                      <select
                        value={newLevel}
                        onChange={(e) => setNewLevel(Number(e.target.value) as CurriculumLevel)}
                        className="w-full bg-slate-950 border border-slate-700 text-white rounded-xl p-2.5 focus:border-emerald-500 focus:outline-none"
                      >
                        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(l => (
                          <option key={l} value={l}>Level {l}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">Difficulty</label>
                      <select
                        value={newDifficulty}
                        onChange={(e) => setNewDifficulty(e.target.value as DifficultyLevel)}
                        className="w-full bg-slate-950 border border-slate-700 text-white rounded-xl p-2.5 focus:border-emerald-500 focus:outline-none"
                      >
                        <option value="Easy">Easy</option>
                        <option value="Medium">Medium</option>
                        <option value="Hard">Hard</option>
                        <option value="Expert">Expert</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">Question Type</label>
                      <select
                        value={newType}
                        onChange={(e) => setNewType(e.target.value as QuestionType)}
                        className="w-full bg-slate-950 border border-slate-700 text-white rounded-xl p-2.5 focus:border-emerald-500 focus:outline-none"
                      >
                        <option value="write-command">Type D — Write Command</option>
                        <option value="multiple-choice">Type A — Multiple Choice</option>
                        <option value="predict-output">Type B — Predict Output</option>
                        <option value="find-error">Type C — Find Error</option>
                        <option value="scenario">Type F — Scenario</option>
                        <option value="multiple-select">Type H — Multiple Select</option>
                        <option value="true-false">Type I — True / False</option>
                        <option value="fix-query">Type J — Fix Query</option>
                      </select>
                    </div>
                  </div>

                  <div className="text-xs space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-slate-300 font-semibold mb-1">Question Title</label>
                        <input
                          type="text"
                          placeholder="e.g. Find Active Patients in Cardiology"
                          value={newTitle}
                          onChange={(e) => setNewTitle(e.target.value)}
                          required
                          className="w-full bg-slate-950 border border-slate-700 text-white rounded-xl p-2.5 focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-300 font-semibold mb-1">Target Dataset</label>
                        <select
                          value={newDataset}
                          onChange={(e) => setNewDataset(e.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 text-white rounded-xl p-2.5 focus:border-emerald-500 focus:outline-none"
                        >
                          <option value="GptData02">School (GptData02)</option>
                          <option value="hospital">Hospital (patients)</option>
                          <option value="banking">Banking (accounts)</option>
                          <option value="ecommerce">E-Commerce (products)</option>
                          <option value="hotel">Hotel (reservations)</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">Scenario Instructions</label>
                      <textarea
                        rows={2}
                        placeholder="Instructions for the student..."
                        value={newScenario}
                        onChange={(e) => setNewScenario(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-700 text-white rounded-xl p-2.5 focus:border-emerald-500 focus:outline-none"
                      />
                    </div>

                    {['write-command', 'fix-query'].includes(newType) ? (
                      <div>
                        <label className="block text-slate-300 font-semibold mb-1">Expected Shell Command</label>
                        <input
                          type="text"
                          placeholder='db.patients.find({ department: "Cardiology", admitted: true })'
                          value={newExpectedCommand}
                          onChange={(e) => setNewExpectedCommand(e.target.value)}
                          required
                          className="w-full bg-slate-950 border border-slate-700 font-mono text-emerald-400 text-xs rounded-xl p-2.5 focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-slate-300 font-semibold mb-1">Options (One per line)</label>
                          <textarea
                            rows={3}
                            value={newOptionsText}
                            onChange={(e) => setNewOptionsText(e.target.value)}
                            className="w-full bg-slate-950 border border-slate-700 text-white font-mono text-xs rounded-xl p-2.5 focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-300 font-semibold mb-1">Correct Index (0-based)</label>
                          <input
                            type="number"
                            min={0}
                            max={10}
                            value={newCorrectOptionIndex}
                            onChange={(e) => setNewCorrectOptionIndex(Number(e.target.value))}
                            className="w-full bg-slate-950 border border-slate-700 text-white rounded-xl p-2.5 focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-slate-300 font-semibold mb-1">Explanation</label>
                        <input
                          type="text"
                          placeholder="Why this is correct..."
                          value={newExplanation}
                          onChange={(e) => setNewExplanation(e.target.value)}
                          required
                          className="w-full bg-slate-950 border border-slate-700 text-white rounded-xl p-2.5 focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-300 font-semibold mb-1">Misconception</label>
                        <input
                          type="text"
                          placeholder="Common mistake..."
                          value={newMisconception}
                          onChange={(e) => setNewMisconception(e.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 text-white rounded-xl p-2.5 focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-300 font-semibold mb-1">Concept Focus</label>
                        <input
                          type="text"
                          placeholder="Key rule..."
                          value={newConceptFocus}
                          onChange={(e) => setNewConceptFocus(e.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 text-white rounded-xl p-2.5 focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end space-x-2 pt-3 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => setShowAddForm(false)}
                      className="px-4 py-2 rounded-xl text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-5 py-2 rounded-xl font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-md shadow-emerald-500/20 transition-all hover:scale-[1.02] active:scale-95"
                    >
                      Save Question
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Modal: Question Inspector & Simulator */}
          {inspectingQuestion && (
            <div 
              onClick={() => setInspectingQuestion(null)}
              className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-fadeIn"
            >
              <div 
                onClick={(e) => e.stopPropagation()}
                className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
              >
                {/* Header */}
                <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-900/90">
                  <div className="flex items-center space-x-2.5">
                    <div className="p-2 bg-purple-500/10 text-purple-400 rounded-xl border border-purple-500/20">
                      <Eye className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-white">Question Inspector & Simulator</h3>
                      <p className="text-[11px] text-slate-400 font-mono">ID: {String(inspectingQuestion.id)} • {String(inspectingQuestion.topic)}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => setInspectingQuestion(null)}
                    className="p-2 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Body */}
                <div className="p-6 overflow-y-auto space-y-4 text-xs flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                      Level {Number(inspectingQuestion.level) || 1}
                    </span>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      {String(inspectingQuestion.difficulty || 'Medium')}
                    </span>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-purple-500/15 text-purple-300 border border-purple-500/30 font-mono">
                      {String(inspectingQuestion.type || 'multiple-choice')}
                    </span>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                      Dataset: {String(inspectingQuestion.datasetName || (inspectingQuestion as any).targetDataset || 'GptData02')}
                    </span>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 font-mono">
                      +{Number(inspectingQuestion.points) || 10} Points
                    </span>
                  </div>

                  <div className="bg-slate-950/70 p-4 rounded-2xl border border-slate-800 space-y-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Prompt / Title</span>
                    <h4 className="text-sm font-bold text-white">
                      {typeof inspectingQuestion.title === 'string' ? inspectingQuestion.title : JSON.stringify(inspectingQuestion.title)}
                    </h4>
                    {inspectingQuestion.scenario && (
                      <p className="text-slate-300 leading-relaxed pt-1 text-xs">
                        {typeof inspectingQuestion.scenario === 'string' ? inspectingQuestion.scenario : JSON.stringify(inspectingQuestion.scenario)}
                      </p>
                    )}
                  </div>

                  {inspectingQuestion.expectedCommand && (
                    <div className="bg-slate-950/80 p-4 rounded-2xl border border-slate-800 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">Expected Shell Command</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(String(inspectingQuestion.expectedCommand || ''));
                            setCopiedQuestionCode(true);
                            setTimeout(() => setCopiedQuestionCode(false), 2000);
                          }}
                          className="text-[11px] font-mono text-slate-400 hover:text-white flex items-center space-x-1"
                        >
                          {copiedQuestionCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedQuestionCode ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                      <pre className="p-3 bg-slate-900 rounded-xl text-emerald-400 font-mono text-xs overflow-x-auto border border-emerald-500/20 whitespace-pre-wrap">
                        {typeof inspectingQuestion.expectedCommand === 'string' ? inspectingQuestion.expectedCommand : JSON.stringify(inspectingQuestion.expectedCommand)}
                      </pre>
                    </div>
                  )}

                  {Array.isArray(inspectingQuestion.options) && inspectingQuestion.options.length > 0 && (
                    <div className="bg-slate-950/70 p-4 rounded-2xl border border-slate-800 space-y-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Options & Solution</span>
                      <div className="space-y-1.5 pt-1">
                        {inspectingQuestion.options.map((opt: any, oIdx: number) => {
                          const isCorrect = oIdx === inspectingQuestion.correctOptionIndex;
                          const optText = typeof opt === 'string'
                            ? opt
                            : (opt && typeof opt === 'object' ? (opt.text || opt.value || opt.label || JSON.stringify(opt)) : String(opt ?? ''));
                          return (
                            <div
                              key={oIdx}
                              className={`p-2.5 rounded-xl border flex items-center justify-between ${
                                isCorrect
                                  ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300 font-semibold'
                                  : 'bg-slate-900/80 border-slate-800 text-slate-300'
                              }`}
                            >
                              <span>{optText}</span>
                              {isCorrect && (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-bold">
                                  Correct Answer
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="bg-slate-950/70 p-4 rounded-2xl border border-slate-800 space-y-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-purple-400 block">Pedagogical Explanation</span>
                    <p className="text-slate-300 text-xs leading-relaxed">
                      {typeof inspectingQuestion.explanation === 'string' ? inspectingQuestion.explanation : JSON.stringify(inspectingQuestion.explanation)}
                    </p>
                    {inspectingQuestion.misconception && (
                      <div className="pt-2 text-[11px] text-amber-300/90 border-t border-slate-800/80">
                        <strong className="text-amber-400">Common Misconception: </strong>
                        {typeof inspectingQuestion.misconception === 'string' ? inspectingQuestion.misconception : JSON.stringify(inspectingQuestion.misconception)}
                      </div>
                    )}
                    {inspectingQuestion.conceptFocus && (
                      <div className="pt-1 text-[11px] text-indigo-300/90">
                        <strong className="text-indigo-400">Concept Focus: </strong>
                        {typeof inspectingQuestion.conceptFocus === 'string' ? inspectingQuestion.conceptFocus : JSON.stringify(inspectingQuestion.conceptFocus)}
                      </div>
                    )}
                  </div>
                </div>

                {/* Footer */}
                <div className="px-6 py-3 border-t border-slate-800 flex items-center justify-between bg-slate-900/90">
                  <div>
                    {(String(inspectingQuestion.id || '').startsWith('custom_') || String(inspectingQuestion.id || '').startsWith('ai_')) && (
                      <button
                        onClick={() => {
                          handleDeleteQuestion(inspectingQuestion.id);
                          setInspectingQuestion(null);
                        }}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-400 hover:bg-rose-500/10 border border-rose-500/30 transition-colors flex items-center space-x-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Custom Question</span>
                      </button>
                    )}
                  </div>
                  <button
                    onClick={() => setInspectingQuestion(null)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white transition-colors"
                  >
                    Close Inspector
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Directory Explorer */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4 shadow-xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="font-bold text-white text-base">
                  Question Bank Directory
                </span>
                <p className="text-xs text-slate-400">
                  Showing {filteredQuestions.length} curated & synthesized exercises
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search by topic, keyword, or command..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="bg-slate-950 border border-slate-700 text-xs text-white pl-9 pr-4 py-2 rounded-xl focus:outline-none focus:border-emerald-500 w-64"
                  />
                </div>

                <select
                  value={selectedTopic}
                  onChange={(e) => setSelectedTopic(e.target.value)}
                  className="bg-slate-950 border border-slate-700 text-xs text-slate-300 rounded-xl px-3.5 py-2 focus:outline-none focus:border-emerald-500"
                >
                  <option value="All">All Topics ({allQuestions.length})</option>
                  {ALL_TOPICS.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="max-h-[640px] overflow-y-auto pr-1 space-y-3">
              {filteredQuestions.map((q) => {
                const isCustom = String(q.id || '').startsWith('custom_') || String(q.id || '').startsWith('ai_');
                return (
                  <div 
                    key={q.id} 
                    className="p-4 sm:p-5 bg-slate-950/70 border border-slate-800/80 rounded-2xl hover:border-slate-700 transition-all space-y-2.5"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                          {String(q.id || '')}
                        </span>
                        <span className="text-xs font-semibold text-emerald-400">
                          {String(q.topic || 'General')}
                        </span>
                        <span className="text-[10px] uppercase font-bold text-slate-400">
                          • Level {Number(q.level) || 1} • {String(q.difficulty || 'Medium')}
                        </span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800">
                          {String(q.type || 'multiple-choice')}
                        </span>
                        {isCustom && (
                          <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-purple-500/10 text-purple-400 border border-purple-500/30">
                            Custom / AI Synthesized
                          </span>
                        )}
                      </div>

                      <div className="flex items-center space-x-2 self-end sm:self-center">
                        <span className="font-mono text-xs font-bold text-amber-400 bg-amber-500/10 px-2.5 py-1 rounded-lg border border-amber-500/20">
                          +{Number(q.points) || 10} pts
                        </span>
                        <button
                          onClick={() => setInspectingQuestion(q)}
                          className="flex items-center space-x-1 px-2.5 py-1 rounded-xl text-xs font-semibold bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 transition-all hover:scale-[1.02] active:scale-95"
                          title="Inspect Question Simulation"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Inspect</span>
                        </button>
                        {isCustom && (
                          <button
                            onClick={() => handleDeleteQuestion(q.id)}
                            className="p-1.5 text-red-400 hover:bg-red-500/10 rounded-lg transition-colors"
                            title="Delete Custom Question"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <h4 className="text-sm font-semibold text-white leading-snug">
                      {typeof q.title === 'string' ? q.title : JSON.stringify(q.title)}
                    </h4>

                    {q.scenario && (
                      <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                        {typeof q.scenario === 'string' ? q.scenario : JSON.stringify(q.scenario)}
                      </p>
                    )}

                    {q.expectedCommand && (
                      <div className="p-2.5 bg-slate-900/90 rounded-xl border border-slate-800 flex items-center justify-between gap-2">
                        <code className="font-mono text-xs text-emerald-400 truncate">
                          {typeof q.expectedCommand === 'string' ? q.expectedCommand : JSON.stringify(q.expectedCommand)}
                        </code>
                        <span className="text-[10px] font-mono text-slate-500 shrink-0">Shell Command</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </ErrorBoundary>
    )}
      <GlobalNotificationPopup audience="admins" userCreatedAt={currentUser?.createdAt} />
    </div>
  );
};
