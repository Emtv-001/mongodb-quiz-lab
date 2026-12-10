import { publicError } from '../_utils/errors.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import connectToDatabase from '../_utils/db.js';
import Learner from '../_models/Learner.js';
import Admin from '../_models/Admin.js';
import { readAnalyticsSession } from '../_utils/analyticsSession.js';
import { readLearnerSession } from '../_utils/learnerSession.js';
import { adminSessionHash } from '../_utils/adminAccess.js';

function profile(account: any) {
  const data = account.toObject ? account.toObject() : { ...account };
  delete data.passwordHash;
  delete data.recoveryPhrase;
  delete data.registrationEmailKey;
  return data;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

    if (req.method === 'GET') {
      const { id, role } = req.query;
      
      if (!id || !role) {
        return res.status(400).json({ valid: false, message: 'Missing parameters' });
      }
      if (role !== 'admin' && role !== 'learner') return res.status(400).json({ valid: false, message: 'Invalid role' });
      const session = role === 'admin' ? readAnalyticsSession(req) : readLearnerSession(req);
      if (!session || session.id !== id) return res.status(401).json({ valid: false, message: 'Please sign in again.' });
      await connectToDatabase();

      if (role === 'admin') {
        const admin = await Admin.findById(session.id);
        if (!admin) {
          return res.status(200).json({ valid: false, reason: 'deleted', message: 'Your admin account has been deleted by a Super Admin.' });
        }
        const hash = await adminSessionHash(admin);
        if (!hash || !session.authenticates(hash)) return res.status(401).json({ valid: false, message: 'Please sign in again.' });
        if (admin.status === 'suspended') {
          return res.status(200).json({ valid: false, reason: 'suspended', message: 'Your admin account has been suspended.' });
        }
        // Return latest admin data so frontend can sync
        return res.status(200).json({ valid: true, user: profile(admin) });
      } 
      else if (role === 'learner') {
        const learner = await Learner.findById(session.id);
        if (!learner) {
          return res.status(200).json({ valid: false, reason: 'deleted', message: 'Your learner account has been permanently deleted by an administrator.' });
        }
        if (!session.authenticates(learner.passwordHash)) return res.status(401).json({ valid: false, message: 'Please sign in again.' });
        if (learner.verified === false) {
          return res.status(200).json({ valid: false, reason: 'suspended', message: 'Your learner account has been suspended or deactivated.' });
        }
        // Return latest learner data so frontend can sync
        return res.status(200).json({ valid: true, user: profile(learner) });
      }

    }

    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  } catch (error: any) {
    return publicError(res, error);
  }
}
