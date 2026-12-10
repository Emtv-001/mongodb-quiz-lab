import { useState, type FormEvent } from 'react';
import { acceptAdminInvitation } from '../../services/adminService';

export function InvitationActivation({ onClose }: { onClose: () => void }) {
  const [code, setCode] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('code') || '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [recoveryPhrase, setRecoveryPhrase] = useState('');
  const inputClass = 'mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-white';

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setMessage('');
    try {
      const result = await acceptAdminInvitation(code, {
        username: String(data.get('username') ?? ''),
        email: String(data.get('email') ?? ''),
        displayName: String(data.get('displayName') ?? ''),
        passwordPlain: String(data.get('password') ?? '')
      });
      if (result.success && result.recoveryPhrase) {
        setRecoveryPhrase(result.recoveryPhrase);
        window.history.replaceState(null, '', window.location.pathname);
      } else {
        setMessage(result.message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mx-auto mt-6 max-w-md space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-6">
      <h1 className="text-xl font-bold text-white">Accept invitation</h1>
      {recoveryPhrase ? <>
        <p>Save your recovery phrase somewhere safe before signing in.</p>
        <p className="select-all break-all font-mono text-emerald-300">{recoveryPhrase}</p>
        <button className="rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-slate-950" onClick={onClose}>Continue to sign in</button>
      </> : (
        <form className="space-y-4" onSubmit={submit}>
          <label className="block">Invitation code<input className={inputClass} value={code} onChange={event => setCode(event.target.value)} required /></label>
          <label className="block">Email<input className={inputClass} name="email" type="email" required /></label>
          <label className="block">Username<input className={inputClass} name="username" autoComplete="username" required /></label>
          <label className="block">Display name<input className={inputClass} name="displayName" /></label>
          <label className="block">Password<input className={inputClass} name="password" type="password" autoComplete="new-password" minLength={6} required /></label>
          {message && <p role="alert" className="text-sm text-red-300">{message}</p>}
          <div className="flex gap-3">
            <button disabled={busy} className="rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-slate-950">{busy ? 'Activating…' : 'Activate account'}</button>
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-600 px-4 py-2">Back to sign in</button>
          </div>
        </form>
      )}
    </section>
  );
}
