import { sha256Sync } from './security';
export const passwordVersion = 'sha256-v2';
export async function hashPassword(password: string): Promise<string> {
  const bytes = new TextEncoder().encode(password.trim());
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
export async function passwordLoginPayload(password: string) {
  return { passwordHash: await hashPassword(password), passwordVersion, legacyPasswordHash: sha256Sync(password.trim()) };
}
