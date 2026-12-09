import { publicError } from '../../_utils/errors.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import connectToDatabase from '../../_utils/db.js';
import Admin from '../../_models/Admin.js';
import { clearAnalyticsSession, setAnalyticsSession } from '../../_utils/analyticsSession.js';
import { acceptsPassword } from '../../_utils/passwords.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  clearAnalyticsSession(res);
  try {
    await connectToDatabase();
    const { username } = req.body ?? {};
    if (typeof username !== 'string' || !username.trim()) return res.status(400).json({ success: false, message: 'Enter your admin email or username.' });
    const clean = (username || '').toLowerCase().trim();
    
    const masterAlias = ['admin', 'admin@mongodbquizlab.com', 'admin@emtvtech.com', 'uzooejims@gmail.com'].includes(clean);
    const user = await Admin.findOne({ $or: [{ email: clean }, { username: clean }, ...(masterAlias ? [{ username: 'admin' }] : [])] });
    
    if (user?.passwordVersion === 'sha256-v2' && req.body.passwordVersion !== 'sha256-v2') return res.status(409).json({ success: false, message: 'This page is out of date. Please refresh it and sign in again.' });
    if (!await acceptsPassword(Admin, user, req.body)) {
      return res.status(401).json({ success: false, message: 'Invalid admin credentials' });
    }
    if (user.status && user.status !== 'active') return res.status(403).json({ success: false, message: 'This account is not active. Please contact the site administrator.' });
    setAnalyticsSession(res, String(user._id), user.passwordHash);
    const safeUser = user.toObject ? user.toObject() : { ...user };
    delete safeUser.passwordHash;
    delete safeUser.recoveryPhrase;
    return res.status(200).json({ success: true, user: safeUser });

  } catch (error: any) {
    return publicError(res, error);
  }
}
