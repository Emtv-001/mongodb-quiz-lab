import { useEffect, useState, type FormEvent } from 'react';
import type { AdminRole, AdminUser } from '../../types/admin';
import { safeUserMessage } from '../../services/passwordRecovery';

const roles: { value: AdminRole; label: string }[] = [
  { value: 'sub-admin', label: 'Sub-admin' },
  { value: 'examiner', label: 'Examiner' },
  { value: 'moderator', label: 'Moderator' }
];
type LearnerChoice = { id: string; email: string; username: string; displayName: string };
const input = 'rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white';

export function AdminManagementRBAC({ currentAdmin }: { currentAdmin: AdminUser }) {
  const [accounts, setAccounts] = useState<AdminUser[]>([]);
  const [identifier, setIdentifier] = useState('');
  const [role, setRole] = useState<AdminRole>('moderator');
  const [selected, setSelected] = useState<LearnerChoice | null>(null);
  const [matches, setMatches] = useState<LearnerChoice[]>([]);
  const [searchStatus, setSearchStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [working, setWorking] = useState('');
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const superAdmin = ['super-admin', 'super_admin'].includes(currentAdmin.role);

  useEffect(() => {
    if (!superAdmin) return;
    let active = true;
    fetch('/api/admin/admins', { cache: 'no-store' })
      .then(async response => {
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.admins)) throw new Error();
        if (active) setAccounts(data.admins);
      }).catch(() => {
        if (active) setNotice({ text: 'Could not load instructor accounts.', error: true });
      });
    return () => { active = false; };
  }, [superAdmin]);

  useEffect(() => {
    const term = identifier.trim();
    if (!superAdmin || selected || term.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/admin/admins?learnerSearch=' + encodeURIComponent(term), {
          cache: 'no-store', signal: controller.signal
        });
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.learners)) throw new Error();
        if (!controller.signal.aborted) {
          setMatches(data.learners);
          setSearchStatus('done');
        }
      } catch {
        if (!controller.signal.aborted) setSearchStatus('error');
      }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [identifier, selected, superAdmin]);

  const change = async (method: 'POST' | 'PUT' | 'DELETE', row: string, body?: Record<string, string>) => {
    if (working) return;
    setWorking(row);
    setNotice(null);
    try {
      const route = method === 'DELETE' ? '/api/admin/admins?id=' + encodeURIComponent(row) : '/api/admin/admins';
      const response = await fetch(route, {
        method,
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) throw new Error(safeUserMessage(data?.message, 'Could not save the instructor change.'));
      if (method === 'POST') {
        setAccounts(previous => [...previous, data.admin]);
        setIdentifier('');
        setSelected(null);
        setMatches([]);
        setSearchStatus('idle');
        setNotice({ text: 'Learner promoted. They can sign in with their existing password.', error: false });
      } else if (method === 'PUT') {
        setAccounts(previous => previous.map(account => account.id === row ? data.admin : account));
        setNotice({ text: 'Instructor access updated.', error: false });
      } else {
        setAccounts(previous => previous.filter(account => account.id !== row));
        setNotice({ text: 'Instructor access removed.', error: false });
      }
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Could not save the instructor change.', error: true });
    } finally {
      setWorking('');
    }
  };

  const promote = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (selected) void change('POST', 'promotion', { learnerId: selected.id, role });
  };

  if (!superAdmin) return null;
  return (
    <section className="space-y-6">
      <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="text-xl font-bold text-white">Promote a learner</h2>
        <p className="text-sm text-slate-300">Choose an existing learner and assign an instructor role.</p>
        <form onSubmit={promote} className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm">Learner email or username
            <input className={input} value={identifier} autoComplete="off" disabled={Boolean(working)}
              onChange={event => {
                const value = event.target.value;
                setIdentifier(value);
                setSelected(null);
                setMatches([]);
                setSearchStatus(value.trim().length >= 2 ? 'loading' : 'idle');
              }} required maxLength={254} />
          </label>
          <label className="grid gap-1 text-sm">Role
            <select className={input} value={role} onChange={event => setRole(event.target.value as AdminRole)}>
              {roles.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <button className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-50" disabled={Boolean(working) || !selected}>
            {working === 'promotion' ? 'Promoting…' : 'Promote learner'}
          </button>
        </form>
        {selected && <p role="status" className="text-sm text-emerald-300">Selected: {selected.displayName} (@{selected.username}) · {selected.email}</p>}
        {!selected && searchStatus === 'loading' && <p role="status" className="text-sm text-slate-300">Searching learners…</p>}
        {!selected && searchStatus === 'error' && <p role="alert" className="text-sm text-red-300">Could not search learners. Edit your search to retry.</p>}
        {!selected && searchStatus === 'done' && (matches.length ? (
          <ul aria-label="Matching learners" className="space-y-2">
            {matches.map(learner => <li key={learner.id}>
              <button type="button" className={input + ' text-left hover:border-emerald-400'}
                disabled={Boolean(working)} onClick={() => setSelected(learner)}>
                {learner.displayName} (@{learner.username}) · {learner.email}
              </button>
            </li>)}
          </ul>
        ) : <p role="status" className="text-sm text-slate-300">No eligible learners found. Try a different email or username.</p>)}
      </div>
      {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? 'text-red-300' : 'text-emerald-300'}>{notice.text}</p>}
      <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="text-xl font-bold text-white">Instructor accounts</h2>
        {accounts.map(account => {
          const protectedAccount = ['super-admin', 'super_admin'].includes(account.role) || account.username === 'admin';
          return (
            <div key={account.id} className="flex flex-wrap items-center gap-3 border-t border-slate-800 pt-3">
              <div className="min-w-48 flex-1">
                <p className="font-semibold text-white">{account.displayName}</p>
                <p className="text-sm text-slate-400">{account.email} · {account.status}</p>
              </div>
              {protectedAccount ? <span className="text-sm text-emerald-300">Super Admin</span> : <>
                <select aria-label={'Role for ' + account.username} className={input} value={account.role} disabled={Boolean(working)}
                  onChange={event => void change('PUT', account.id, { id: account.id, role: event.target.value })}>
                  {!roles.some(option => option.value === account.role) && <option value={account.role}>{account.role}</option>}
                  {roles.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
                <button className={input} disabled={Boolean(working)} onClick={() => {
                  void change('PUT', account.id, { id: account.id, status: account.status === 'active' ? 'suspended' : 'active' });
                }}>{account.status === 'active' ? 'Suspend' : 'Reactivate'}</button>
                <button className={input + ' text-red-300'} disabled={Boolean(working)} onClick={() => {
                  if (window.confirm('Remove instructor access for ' + account.username + '?')) void change('DELETE', account.id);
                }}>Remove access</button>
              </>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
