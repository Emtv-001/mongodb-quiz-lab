import type { VercelRequest, VercelResponse } from '@vercel/node';
import Admin from '../_models/Admin.js';
import Learner from '../_models/Learner.js';
import connectToDatabase from './db.js';
import { readAnalyticsSession } from './analyticsSession.js';

import { isSuperAdmin, isManagedRole, rolePermissions } from './adminRoles.js';
export { isSuperAdmin, isManagedRole, rolePermissions };

export async function adminSessionHash(admin: { learnerId?: unknown; passwordHash?: string }): Promise<string | null> {
  if (!admin.learnerId) return admin.passwordHash ?? null;
  const learner = await Learner.findById(admin.learnerId).select('passwordHash verified').lean();
  return learner && learner.verified !== false ? learner.passwordHash : null;
}

export async function requireAdmin(req: VercelRequest, res: VercelResponse, permission?: keyof ReturnType<typeof rolePermissions> | 'super-admin') {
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
      const permissions = rolePermissions(admin.role);
      if ((isSuperAdmin(admin.role) || isManagedRole(admin.role)) &&
          (!permission || (permission === 'super-admin' ? isSuperAdmin(admin.role) : permissions[permission] === true))) {
        return { ...admin, permissions };
      }
      res.status(403).json({ success: false, message: 'Your admin account does not have permission to perform this action.' });
      return null;
    }
  }
  res.status(401).json({ success: false, message: 'Please sign in to the instructor portal again.' });
  return null;
}
