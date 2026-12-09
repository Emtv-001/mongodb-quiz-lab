import { createHmac, randomInt, randomBytes, timingSafeEqual } from 'node:crypto';
import type { VercelResponse } from '@vercel/node';
import PasswordReset from '../_models/PasswordReset.js';
import { deliverEmail } from '../send-email.js';

const digest = (email: string, code: string) => {
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.MONGODB_URI;
  if (!secret) throw new Error('Registration signing is unavailable');
  return createHmac('sha256', secret).update(JSON.stringify(['registration', email, code])).digest('hex');
};

export async function requestRegistrationCode(email: string, res: VercelResponse) {
  const now = new Date();
  const code = String(randomInt(100000, 1000000));
  const id = 'registration:' + email;
  const codeHash = digest(email, code);
  try {
    await PasswordReset.findOneAndUpdate({ _id: id, requestedAt: { $lte: new Date(+now - 60000) } }, {
      $set: { codeHash, requestedAt: now, expiresAt: new Date(+now + 300000), attempts: 0 }
    }, { upsert: true });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    return res.status(429).json({ success: false, message: 'Wait one minute before requesting another code.' });
  }
  let delivered = false;
  await deliverEmail({ to: email, subject: 'MongoDB Quiz Lab registration code', text: 'Your registration code is ' + code + '. It expires in five minutes.' },
    { status() { return this; }, json(data: { success?: boolean }) { delivered = data.success === true; } } as VercelResponse);
  if (!delivered) {
    await PasswordReset.deleteOne({ _id: id, codeHash });
    return res.status(503).json({ success: false, message: 'The verification email could not be sent. Please try again.' });
  }
  return res.status(200).json({ success: true, message: 'Check your email for the verification code.' });
}

export async function consumeRegistrationCode(email: string, code: unknown) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return false;
  const filter = { _id: 'registration:' + email, expiresAt: { $gt: new Date() } };
  const challenge = await PasswordReset.findOneAndUpdate({ ...filter, attempts: { $lt: 5 } }, { $inc: { attempts: 1 } });
  const stored = challenge?.codeHash;
  if (typeof stored !== 'string' || !/^[a-f0-9]{64}$/.test(stored)) return false;
  if (!timingSafeEqual(Buffer.from(stored, 'hex'), Buffer.from(digest(email, code), 'hex'))) return false;
  return Boolean(await PasswordReset.findOneAndDelete({ ...filter, codeHash: stored }));
}

export const newRecoveryPhrase = () => 'REC-' + randomBytes(12).toString('hex').toUpperCase().match(/.{6}/g)!.join('-');
