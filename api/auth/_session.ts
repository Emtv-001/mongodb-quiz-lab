import type { VercelRequest, VercelResponse } from '@vercel/node';
import connectToDatabase from '../_utils/db.js';
import { readAnalyticsSession } from '../_utils/analyticsSession.js';
import { readLearnerSession } from '../_utils/learnerSession.js';
import { publicError } from '../_utils/errors.js';
import Learner from '../_models/Learner.js';
import Admin from '../_models/Admin.js';
import { adminSessionHash, isSuperAdmin, isManagedRole, rolePermissions } from '../_utils/adminAccess.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).end();
  if (req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).end();
  const learnerSession = readLearnerSession(req);
  const instructorSession = readAnalyticsSession(req);
  if (!learnerSession && !instructorSession) return res.status(200).json({ success: true });

  try {
    await connectToDatabase();
    const [learner, admin] = await Promise.all([
      learnerSession ? Learner.findById(learnerSession.id).lean() : null,
      instructorSession ? Admin.findById(instructorSession.id)
        .select('username displayName email passwordHash learnerId role status permissions createdAt createdBy lastActive').lean() : null
    ]);
    const profiles: Record<string, unknown> = {};
    if (learner && learnerSession && learner.verified !== false && learnerSession.authenticates(learner.passwordHash)) {
      const { passwordHash, recoveryPhrase, registrationEmailKey, ...profile } = learner;
      profiles.learner = { ...profile, id: String(learner._id) };
      profiles.learnerExpiresAt = learnerSession.expiresAt;
    }
    const adminHash = admin && (!admin.status || admin.status === 'active') ? await adminSessionHash(admin) : null;
    if (admin && adminHash && (isSuperAdmin(admin.role) || isManagedRole(admin.role)) && instructorSession?.authenticates(adminHash)) {
      const { _id, username, displayName, email, role, status, createdAt, createdBy, lastActive } = admin;
      profiles.admin = { id: String(_id), username, displayName, email, role, permissions: rolePermissions(role), status: status || 'active', createdAt, createdBy, lastActive };
      profiles.adminExpiresAt = instructorSession.expiresAt;
    }
    return res.status(200).json({ success: true, ...profiles });
  } catch (error) {
    return publicError(res, error);
  }
}
