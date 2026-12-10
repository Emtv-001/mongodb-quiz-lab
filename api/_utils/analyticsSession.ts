import { createHmac, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { appendSessionCookie } from './sessionCookie.js';

const cookieName = 'quizlab_admin_session';
const lifetime = 60 * 60;
const key = () => process.env.ADMIN_SESSION_SECRET || process.env.MONGODB_URI;

function signature(payload: string, passwordHash: string) {
  return createHmac('sha256', key()!).update(JSON.stringify(['quizlab-admin-session-v2', payload, passwordHash])).digest('hex');
}

export function setAnalyticsSession(res: VercelResponse, id: string, passwordHash: string) {
  if (!key()) return;
  const payload = id + '.' + (Math.floor(Date.now() / 1000) + lifetime);
  // The browser receives a session cookie. The signed token carries the absolute expiry.
  appendSessionCookie(res, cookieName + '=' + payload + '.' + signature(payload, passwordHash) +
    '; Path=/api; HttpOnly; SameSite=Strict; Secure');
}

export function clearAnalyticsSession(res: VercelResponse) {
  appendSessionCookie(res, cookieName + '=; Path=/api; HttpOnly; SameSite=Strict; Secure; Max-Age=0');
}

export function readAnalyticsSession(req: VercelRequest) {
  const value = req.headers.cookie?.split(';').map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  if (!key() || !value || !/^[a-f0-9]{24}\.[0-9]{10}\.[a-f0-9]{64}$/.test(value)) return;
  const [id, expires, digest] = value.split('.');
  if (Number(expires) <= Math.floor(Date.now() / 1000)) return;
  return {
    id,
    expiresAt: Number(expires) * 1000,
    authenticates: (passwordHash: string) => timingSafeEqual(
      Buffer.from(digest, 'hex'), Buffer.from(signature(id + '.' + expires, passwordHash), 'hex')
    )
  };
}
