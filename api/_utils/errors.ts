import { randomUUID } from 'node:crypto';
import type { VercelResponse } from '@vercel/node';
export function publicError(res: VercelResponse, error: unknown) {
  const duplicate = (error as { code?: number })?.code === 11000;
  const reference = randomUUID();
  console.error('Request failed', { reference, category: duplicate ? 'duplicate' : 'internal' });
  return res.status(duplicate ? 409 : 500).json({ success: false, reference,
    message: duplicate ? 'An account with these details already exists. Please sign in or recover the existing account.' : 'We could not complete your request. Please try again shortly.' });
}
