import type { VercelRequest, VercelResponse } from '@vercel/node';
import connectToDatabase from '../_utils/db.js';
import Learner from '../_models/Learner.js';
import Admin from '../_models/Admin.js';
import { clearLearnerSession, setLearnerSession } from '../_utils/learnerSession.js';
import { clearAnalyticsSession, setAnalyticsSession } from '../_utils/analyticsSession.js';
import { acceptsPassword } from '../_utils/passwords.js';
import { publicError } from '../_utils/errors.js';
import { signInRetryAfter } from '../_utils/signInCooldown.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.headers?.['sec-fetch-site'] === 'cross-site') return res.status(403).end();
  if (req.method === 'DELETE') {
    clearLearnerSession(res);
    clearAnalyticsSession(res);
    return res.status(204).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  }

  try {
    const { emailOrUsername } = req.body ?? {};
    if (typeof emailOrUsername !== 'string' || !emailOrUsername.trim() || emailOrUsername.length > 254) {
      return res.status(400).json({ success: false, message: 'Enter your registered email or username.' });
    }
    const clean = emailOrUsername.trim().toLowerCase();
    await connectToDatabase();
    const retryAfter = await signInRetryAfter(req, clean);
    if (retryAfter) {
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ success: false, message: 'Too many sign-in attempts. Please wait and try again.' });
    }
    const identity = { $or: [{ email: clean }, { username: clean }] };
    const [learner, adminMatch] = await Promise.all([Learner.findOne(identity), Admin.findOne(identity)]);
    const masterAliases = ['admin@mongodbquizlab.com', 'admin@emtvtech.com', 'uzooejims@gmail.com'];
    const admin = adminMatch || (learner ? await Admin.findOne({ learnerId: learner._id }) : null) ||
      (masterAliases.includes(clean) ? await Admin.findOne({ username: 'admin' }) : null);
    // Sharing an email never grants access to the other account without its password.
    const [learnerOk, standaloneAdminOk] = await Promise.all([
      Boolean(learner && learner.verified !== false) && acceptsPassword(Learner, learner, req.body),
      Boolean(admin && !admin.learnerId && (!admin.status || admin.status === 'active')) && acceptsPassword(Admin, admin, req.body)
    ]);
    const linkedAdminOk = Boolean(learnerOk && admin?.learnerId && String(admin.learnerId) === String(learner._id) &&
      (!admin.status || admin.status === 'active'));
    const adminOk = standaloneAdminOk || linkedAdminOk;
    if (!learnerOk && !adminOk) {
      return res.status(401).json({ success: false, message: 'Invalid email/username or password.' });
    }
    if (adminOk) setAnalyticsSession(res, String(admin._id), linkedAdminOk ? learner.passwordHash : admin.passwordHash);
    else clearAnalyticsSession(res);
    if (learnerOk) setLearnerSession(res, String(learner._id), learner.passwordHash);
    else clearLearnerSession(res);
    const user = learnerOk ? (learner.toObject ? learner.toObject() : { ...learner }) : null;
    if (user) {
      delete user.passwordHash;
      delete user.recoveryPhrase;
      delete user.registrationEmailKey;
    }
    return res.status(200).json({ success: true, user });
  } catch (error) {
    return publicError(res, error);
  }
}
