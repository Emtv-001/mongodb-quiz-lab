import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHmac, randomInt } from 'node:crypto';
import mongoose from 'mongoose';
import connectToDatabase from '../_utils/db.js';
import Learner from '../_models/Learner.js';
import Admin from '../_models/Admin.js';
import PasswordReset from '../_models/PasswordReset.js';
import { deliverEmail } from '../send-email.js';
import { publicError } from '../_utils/errors.js';

const normalize = (value: string) => value.replace(/[\s-]/g, '').toUpperCase();
const hash = (target: string, value: string) => {
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.MONGODB_URI;
  if (!secret) throw new Error('Reset signing configuration missing');
  return createHmac('sha256', secret).update(JSON.stringify(['password-reset', target, value])).digest('hex');
};
const invalidProof = (res: VercelResponse) => res.status(400).json({
  success: false, message: 'The verification code or recovery phrase is incorrect or expired. Please try again or request a new code.'
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ success: false, message: 'Method not allowed.' });
  if (req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).json({ success: false, message: 'Request not allowed.' });
  try {
    const body = req.body ?? {};
    const input = body.emailOrUsername ?? body.email ?? body.username;
    if (typeof input !== 'string' || !input.trim() || input.length > 254) return res.status(400).json({ success: false, message: 'Enter your registered email or username.' });
    const identifier = input.trim().toLowerCase();
    if (!['admin', 'learner', 'site'].includes(body.role)) return res.status(400).json({ success: false, message: 'Please use the password recovery screen for your account type.' });
    if (!['request', 'complete', undefined].includes(body.action)) return invalidProof(res);
    await connectToDatabase();
    const masterAlias = ['admin', 'admin@mongodbquizlab.com', 'admin@emtvtech.com', 'uzooejims@gmail.com'].includes(identifier);
    const adminFilter = { $or: [{ email: identifier }, { username: identifier }, ...(masterAlias ? [{ username: 'admin' }] : [])] };
    const learnerFilter = { $or: [{ email: identifier }, { username: identifier }] };
    let role = body.role;
    let account: any;
    if (role === 'site') {
      // An email code uses the matching learner first. A recovery phrase identifies its own account.
      account = await Learner.findOne(learnerFilter);
      role = account ? 'learner' : 'admin';
      if (!account) account = await Admin.findOne(adminFilter);
      else if (typeof body.recoveryPhrase === 'string' && body.recoveryPhrase.length <= 128) {
        const phrase = normalize(body.recoveryPhrase);
        if (phrase && phrase !== normalize(account.recoveryPhrase || '') && !/^\d+$/.test(phrase)) {
          const alternate = await Admin.findOne(adminFilter);
          if (alternate?.recoveryPhrase && normalize(alternate.recoveryPhrase) === phrase) {
            account = alternate;
            role = 'admin';
          }
        }
      }
    } else {
      account = role === 'admin' ? await Admin.findOne(adminFilter) : await Learner.findOne(learnerFilter);
    }
    if (role === 'admin' && account?.learnerId) {
      account = await Learner.findById(account.learnerId);
      role = 'learner';
    }
    if (!account) return res.status(400).json({ success: false, message: 'We could not verify this account. Check your details or contact the site administrator.' });
    const Model: any = role === 'admin' ? Admin : Learner;
    const target = role + ':' + String(account._id);
    const now = new Date();
    if (body.action === 'request') {
      const code = String(randomInt(100000, 1000000));
      let challenge;
      try {
        challenge = await PasswordReset.findOneAndUpdate({
          _id: target, $or: [{ requestedAt: { $lte: new Date(Date.now() - 60000) } }, { requestedAt: { $exists: false } }]
        }, { $set: { codeHash: hash(target, code), expiresAt: new Date(Date.now() + 300000), requestedAt: now, attempts: 0 } },
        { upsert: true, new: true });
      } catch (error) {
        if ((error as { code?: number }).code === 11000) return res.status(429).json({ success: false, message: 'Please wait one minute before requesting another code.' });
        throw error;
      }
      let delivered = false;
      const mailResponse = {
        status() { return this; },
        json(data: { success?: boolean }) { delivered = data.success === true; return this; }
      };
      await deliverEmail({
        to: account.email, subject: 'MongoDB Quiz Lab password reset',
        text: 'Your password reset code is ' + code + '. It expires in 5 minutes. If you did not request this, ignore this email.'
      }, mailResponse as unknown as VercelResponse);
      if (!delivered) {
        await PasswordReset.deleteOne({ _id: target, codeHash: challenge.codeHash });
        return res.status(503).json({ success: false, message: 'We could not send the reset email. Please try again shortly or use your recovery phrase.' });
      }
      return res.status(200).json({ success: true, message: 'A verification code has been sent to your registered email. It expires in 5 minutes.' });
    }
    if (typeof body.newPasswordHash !== 'string' || !/^[a-f0-9]{64}$/i.test(body.newPasswordHash)) return res.status(400).json({ success: false, message: 'Enter a valid new password.' });
    const phrase = typeof body.recoveryPhrase === 'string' ? normalize(body.recoveryPhrase) : '';
    const phraseValid = phrase && !(role === "admin" && /^\d+$/.test(phrase)) && account.recoveryPhrase && phrase === normalize(account.recoveryPhrase);
    let challenge: any;
    if (!phraseValid) {
      if (typeof body.otpCode !== 'string' || !/^\d{6}$/.test(body.otpCode)) return invalidProof(res);
      challenge = await PasswordReset.findOneAndUpdate({
        _id: target, expiresAt: { $gt: now }, attempts: { $lt: 5 }
      }, { $inc: { attempts: 1 } }, { new: true });
      if (!challenge || challenge.codeHash !== hash(target, body.otpCode)) return invalidProof(res);
    }
    const session = await mongoose.startSession();
    let updated = false;
    try {
      await session.withTransaction(async () => {
        updated = false;
        if (!phraseValid) {
          const consumed = await PasswordReset.findOneAndDelete({ _id: target, codeHash: challenge.codeHash, expiresAt: { $gt: new Date() } }, { session });
          if (!consumed) return;
        }
        const result = await Model.updateOne({ _id: account._id, passwordHash: account.passwordHash }, { $set: { passwordHash: body.newPasswordHash, passwordVersion: body.passwordVersion === 'sha256-v2' ? 'sha256-v2' : 'legacy' } }, { session, runValidators: true });
        if (result.matchedCount !== 1) throw new Error('Account changed during reset');
        await PasswordReset.deleteOne({ _id: target }, { session });
        updated = true;
      });
    } finally { await session.endSession(); }
    if (!updated) return invalidProof(res);
    return res.status(200).json({ success: true, message: 'Password updated. You can now sign in with your new password.' });
  } catch (error) { return publicError(res, error); }
}

