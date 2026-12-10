import type { VercelRequest, VercelResponse } from '@vercel/node';
import Admin from '../_models/Admin.js';
import Learner from '../_models/Learner.js';
import connectToDatabase from './db.js';
import { readAnalyticsSession } from './analyticsSession.js';

export const isSuperAdmin = (role: string) => role === 'super-admin' || role === 'super_admin';

export async function adminSessionHash(admin: { learnerId?: unknown; passwordHash?: string }): Promise<string | null> {
  if (!admin.learnerId) return admin.passwordHash ?? null;
  const learner = await Learner.findById(admin.learnerId).select('passwordHash verified').lean();
  return learner && learner.verified !== false ? learner.passwordHash : null;
}

export async function requireAdmin(req: VercelRequest, res: VercelResponse, permission?: string) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.headers['sec-fetch-site'] === 'cross-site') {
    res.status(403).json({ success: false, message: 'Request denied.' });
    return null;
  }
  const session = readAnalyticsSession(req);
  if (session) {
    await connectToDatabase();
    const admin = await Admin.findById(session.id)
      .select('username displayName email passwordHash learnerId role status permissions createdAt createdBy lastActive').lean();
    const hash = admin && (!admin.status || admin.status === 'active') ? await adminSessionHash(admin) : null;
    if (admin && hash && session.authenticates(hash)) {
      if (!permission || isSuperAdmin(admin.role) || (permission !== 'super-admin' && admin.permissions?.[permission] === true)) return admin;
      res.status(403).json({ success: false, message: 'Your admin account does not have permission to perform this action.' });
      return null;
    }
  }
  res.status(401).json({ success: false, message: 'Please sign in to the instructor portal again.' });
  return null;
}
