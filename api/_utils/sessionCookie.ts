import type { VercelResponse } from '@vercel/node';

export function appendSessionCookie(res: VercelResponse, cookie: string) {
  const previous = res.getHeader?.('Set-Cookie');
  if (previous) {
    res.setHeader('Set-Cookie', [...(Array.isArray(previous) ? previous : [String(previous)]), cookie]);
  } else {
    res.setHeader('Set-Cookie', cookie);
  }
}
