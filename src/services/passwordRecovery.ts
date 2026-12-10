import { hashPassword, passwordVersion } from './passwordHash';

export function safeUserMessage(value: unknown, fallback = 'We could not complete your request. Please try again shortly.'): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 350 ||
      /E\d{4,}|duplicate key|collection:|index:|Mongo(?:Server|Network|DB)|mongodb(?:\+srv)?:|stack|SyntaxError|Unexpected token|<html|<!doctype|API.?key|passwordHash|ECONN|ENOTFOUND|FUNCTION_INVOCATION|fetch failed|TypeError/i.test(value)) return fallback;
  return value;
}
async function call(body: Record<string, unknown>) {
  try {
    const response = await fetch('/api/auth/reset-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => null);
    return { success: response.ok && data?.success === true, message: safeUserMessage(data?.message) };
  } catch {
    return { success: false, message: 'We could not connect. Please check your internet connection and try again.' };
  }
}
const key = (role: string) => 'quizlab_reset_' + role;
export async function requestRecovery(identifier: string, role: 'admin' | 'learner' | 'site') {
  if (!identifier.trim()) return { success: false, message: 'Enter your registered email or username.' };
  const result = await call({ action: 'request', role, emailOrUsername: identifier.trim() });
  if (result.success) sessionStorage.setItem(key(role), JSON.stringify({ identifier: identifier.trim(), expiresAt: Date.now() + 300000 }));
  return result;
}
export function enterRecoveryCode(identifier: string | undefined, code: string, role: 'admin' | 'learner' | 'site') {
  try {
    const session = JSON.parse(sessionStorage.getItem(key(role)) || 'null');
    if (!session || Date.now() > session.expiresAt || (identifier && session.identifier.toLowerCase() !== identifier.trim().toLowerCase())) return { success: false, message: 'Please request a new verification code for this account.' };
    if (!/^\d{6}$/.test(code.trim())) return { success: false, message: 'Enter the six-digit code from your reset email.' };
    session.code = code.trim();
    sessionStorage.setItem(key(role), JSON.stringify(session));
    return { success: true, message: 'Code entered. It will be verified when you reset your password.' };
  } catch { return { success: false, message: 'Please request a new verification code.' }; }
}
export async function finishRecovery(password: string, role: 'admin' | 'learner' | 'site', identifier?: string) {
  if (password.trim().length < 6) return { success: false, message: 'New password must be at least six characters long.' };
  try {
    const session = JSON.parse(sessionStorage.getItem(key(role)) || 'null');
    if (!session?.code || Date.now() > session.expiresAt || (identifier && session.identifier.toLowerCase() !== identifier.trim().toLowerCase())) return { success: false, message: 'Please request and enter a new verification code.' };
    const result = await call({ role, emailOrUsername: session.identifier, otpCode: session.code, newPasswordHash: await hashPassword(password), passwordVersion });
    if (result.success) sessionStorage.removeItem(key(role));
    return result;
  } catch { return { success: false, message: 'Please request a new verification code.' }; }
}
export async function recoverWithPhrase(identifier: string, phrase: string, password: string, role: 'admin' | 'learner' | 'site') {
  if (!identifier.trim() || !phrase.trim()) return { success: false, message: 'Enter your registered email or username and recovery phrase.' };
  if (password.trim().length < 6) return { success: false, message: 'New password must be at least six characters long.' };
  return call({ role, emailOrUsername: identifier.trim(), recoveryPhrase: phrase.trim(), newPasswordHash: await hashPassword(password), passwordVersion });
}
