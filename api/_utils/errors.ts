import { randomUUID } from 'node:crypto';
import type { VercelResponse } from '@vercel/node';
export function publicError(res: VercelResponse, error: unknown, context?: { operation: string; phase: string }) {
  const code = (error as { code?: unknown })?.code;
  const duplicate = code === 11000;
  const reference = randomUUID();
  console.error('Request failed', { reference, category: duplicate ? 'duplicate' : 'internal',
    ...(context ? { ...context, ...(typeof code === 'number' ? { errorCode: code } : {}) } : {}) });
  return res.status(duplicate ? 409 : 500).json({ success: false, reference,
    message: duplicate ? 'An account with these details already exists. Please sign in or recover the existing account.' : 'We could not complete your request. Please try again shortly.' });
}
