import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import type { VercelRequest } from '@vercel/node';
import SignInAttempt from '../_models/SignInAttempt.js';

const windowMs = 5 * 60 * 1000;

function sourceAddress(req: VercelRequest) {
  // Vercel supplies and overwrites its forwarding header. Local requests use their socket.
  const forwarded = process.env.VERCEL === '1' ? req.headers['x-vercel-forwarded-for'] : undefined;
  const ip = typeof forwarded === 'string' ? forwarded.trim() : '';
  return isIP(ip) ? ip : req.socket?.remoteAddress || 'unknown';
}

async function reserve(id: string, limit: number, expiresAt: Date) {
  const filter = { _id: id, count: { $lt: limit } };
  const update = { $inc: { count: 1 }, $setOnInsert: { expiresAt } };
  try {
    const result = await SignInAttempt.updateOne(filter, update, { upsert: true, setDefaultsOnInsert: false });
    return result.matchedCount === 1 || result.upsertedCount === 1;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    // Another request inserted this bucket, or the existing bucket reached its limit.
    const result = await SignInAttempt.updateOne(filter, update);
    return result.matchedCount === 1;
  }
}

export async function signInRetryAfter(req: VercelRequest, identifier: string, now = Date.now()): Promise<number> {
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.MONGODB_URI;
  if (!secret) throw new Error('Sign-in protection is not configured.');
  const window = Math.floor(now / windowMs);
  const expiresAt = new Date((window + 1) * windowMs);
  const source = sourceAddress(req);
  const bucket = (...parts: string[]) => createHmac('sha256', secret)
    .update(JSON.stringify(['sign-in-attempt', window, ...parts])).digest('hex');
  const retryAfter = Math.ceil((expiresAt.getTime() - now) / 1000);

  if (!await reserve(bucket('source', source), 25, expiresAt)) return retryAfter;
  if (!await reserve(bucket('pair', source, identifier), 5, expiresAt)) return retryAfter;
  return await reserve(bucket('identifier', identifier), 25, expiresAt) ? 0 : retryAfter;
}
