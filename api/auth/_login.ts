import type { VercelRequest, VercelResponse } from '@vercel/node';
import connectToDatabase from '../_utils/db.js';
import Learner from '../_models/Learner.js';
import { setLearnerSession } from '../_utils/learnerSession.js';
import { acceptsPassword } from '../_utils/passwords.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  }

  try {
    await connectToDatabase();
    
    const { emailOrUsername } = req.body ?? {};
    if (typeof emailOrUsername !== 'string' || !emailOrUsername.trim()) return res.status(400).json({ success: false, message: 'Enter your registered email or username.' });
    const clean = emailOrUsername.trim().toLowerCase();

    const user = await Learner.findOne({ 
      $or: [{ email: clean }, { username: clean }] 
    });

    if (user?.passwordVersion === 'sha256-v2' && req.body.passwordVersion !== 'sha256-v2') return res.status(409).json({ success: false, message: 'This page is out of date. Please refresh it and sign in again.' });
    if (!await acceptsPassword(Learner, user, req.body)) {
      return res.status(401).json({ success: false, message: 'Invalid email/username or password.' });
    }

    if (user.verified === false) return res.status(403).json({ success: false, message: 'This account is not active. Please contact the site administrator.' });
    setLearnerSession(res, String(user._id), user.passwordHash);
    return res.status(200).json({ success: true, user });
  } catch (error: any) {
    console.error('Login error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}
