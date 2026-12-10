import type { NavTab } from '../components/layout/Sidebar';
const tabs = new Set<NavTab>(['dashboard', 'learner-hub', 'register', 'practice', 'quiz', 'mock-exam-selector', 'challenge', 'mastery', 'topic-practice', 'weak-areas', 'revision', 'flashcards', 'study-notes', 'datasets', 'review', 'feedback', 'admin']);

export function registrationIntent(search: string) {
  const params = new URLSearchParams(search);
  const referral = (params.get('ref') || params.get('referral') || '').trim().toUpperCase();
  return { referral, requested: Boolean(referral || params.get('tab') === 'register') };
}
export function isAdminEntry(pathname: string, search: string) {
  return /^\/admin\/?$/.test(pathname) || (pathname === '/' && new URLSearchParams(search).get('tab') === 'admin');
}

export function initialTab(search: string, savedTab: string | null, signedIn: boolean, pathname = '/'): NavTab {
  if (isAdminEntry(pathname, search)) return 'admin';
  if (registrationIntent(search).requested) return signedIn ? 'learner-hub' : 'register';
  // Registration is a one-time action, never a saved startup destination.
  if (savedTab === 'register') return signedIn ? 'learner-hub' : 'dashboard';
  return savedTab !== 'admin' && tabs.has(savedTab as NavTab) ? savedTab as NavTab : 'dashboard';
}
export function accountTab(tab: NavTab, signedIn: boolean): NavTab {
  return signedIn && tab === 'register' ? 'learner-hub' : tab;
}
export function savedNavigationTab(tab: NavTab): NavTab {
  return tab === 'register' || tab === 'admin' ? 'dashboard' : tab;
}
export function consumeRegistrationLink() {
  const url = new URL(window.location.href);
  url.searchParams.delete('ref');
  url.searchParams.delete('referral');
  if (url.searchParams.get('tab') === 'register') url.searchParams.delete('tab');
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
}
