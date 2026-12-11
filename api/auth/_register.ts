import { publicError } from '../_utils/errors.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import connectToDatabase from '../_utils/db.js';
import Learner from '../_models/Learner.js';
import { setLearnerSession } from '../_utils/learnerSession.js';
import { consumeRegistrationCode, newRecoveryPhrase, requestRegistrationCode } from '../_utils/registrationOtp.js';
import { registrationEmailExists, registrationEmailIdentity } from '../_utils/registrationEmail.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  }

  let phase = 'validate-request';
  try {
    if (req.headers?.['sec-fetch-site'] === 'cross-site') return res.status(403).json({ success: false, message: 'Request denied.' });
    const { action, email, username, displayName, passwordHash, otpCode, referralCode: inputRefCode } = req.body ?? {};
    const cleanEmail = typeof email === 'string' ? email.toLowerCase().trim() : '';
    if (cleanEmail.length > 254 || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address.' });
    }
    phase = 'check-email';
    await connectToDatabase();
    if (await registrationEmailExists(cleanEmail)) {
      return res.status(409).json({ success: false, message: 'This email or a similar address is already registered. Sign in or use a different email.' });
    }
    if (action === 'request') {
      // A known index or storage setup failure should not lead to a verification email.
      phase = 'prepare-learner-storage';
      await Learner.init();
      phase = 'send-code';
      return await requestRegistrationCode(cleanEmail, res);
    }
    const cleanUsername = typeof username === 'string' ? username.toLowerCase().trim() : '';
    if (!/^[a-z0-9_]{3,40}$/.test(cleanUsername) || typeof passwordHash !== 'string' || !/^[a-f0-9]{64}$/.test(passwordHash) ||
        req.body.passwordVersion !== 'sha256-v2' || (displayName !== undefined && (typeof displayName !== 'string' || displayName.length > 100))) {
      return res.status(400).json({ success: false, message: 'Invalid registration details.' });
    }
    phase = 'check-learner-identity';
    const existingUser = await Learner.findOne({
      $or: [{ email: cleanEmail }, { username: cleanUsername }]
    });
    if (existingUser) {
      return res.status(400).json({ success: false, message: 'Email or username already exists' });
    }

    phase = 'prepare-learner-storage';
    await Learner.init();
    phase = 'verify-code';
    if (!await consumeRegistrationCode(cleanEmail, otpCode)) {
      return res.status(400).json({ success: false, message: 'The verification code is invalid or expired. Request a new code if needed.' });
    }
    const recoveryPhrase = newRecoveryPhrase();

    // Generate unique referral code for this new learner
    const prefix = cleanUsername.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || 'USER';
    const randomSuffix = Math.random().toString(36).substring(2, 6).toUpperCase();
    const userRefCode = `REF-${prefix}-${randomSuffix}`;

    let referredByUsername: string | null = null;
    let bonusCoinsForNewUser = 0;
    let bonusXpForNewUser = 0;

    // Check referral code if provided
    phase = 'lookup-referral';
    if (inputRefCode && typeof inputRefCode === 'string' && inputRefCode.trim()) {
      const cleanInputRef = inputRefCode.trim().toUpperCase();
      const referrerUser = await Learner.findOne({
        $or: [
          { referralCode: cleanInputRef },
          { username: cleanInputRef.toLowerCase() }
        ]
      });

      // Prevent self-referral
      if (referrerUser && referrerUser.username.toLowerCase() !== cleanUsername) {
        referredByUsername = referrerUser.username;
        bonusCoinsForNewUser = 150; // New user gets 100 base + 150 referral bonus = 250 coins
        bonusXpForNewUser = 250;    // New user gets 250 base + 250 referral bonus = 500 XP

        // Add pending referral entry to referrer's network (unlocked when user hits 750 XP or 350 Coins)
        if (!referrerUser.referrals) referrerUser.referrals = [];
        referrerUser.referrals.unshift({
          username: cleanUsername,
          displayName: displayName || cleanUsername,
          date: new Date(),
          status: 'pending',
          targetXp: 750,
          targetCoins: 350,
          currentXp: 250 + bonusXpForNewUser, // starting 500 XP
          currentCoins: 100 + bonusCoinsForNewUser, // starting 250 Coins
          bonusCoins: 250,
          bonusXp: 500,
          unlockedAt: null
        });

        await referrerUser.save();
      }
    }

    const baseCoins = 100;
    const baseXp = 250;
    const totalCoins = baseCoins + bonusCoinsForNewUser;
    const totalXp = baseXp + bonusXpForNewUser;

    phase = 'save-learner';
    const newUser = await Learner.create({
      email: cleanEmail,
      registrationEmailKey: registrationEmailIdentity(cleanEmail).key,
      username: cleanUsername,
      displayName: displayName || cleanUsername,
      passwordHash,
      passwordVersion: req.body.passwordVersion === 'sha256-v2' ? 'sha256-v2' : 'legacy',
      recoveryPhrase,
      coins: totalCoins,
      xp: totalXp,
      verified: true,
      referralCode: userRefCode,
      referredBy: referredByUsername,
      referralCount: 0,
      referralBonusCoins: bonusCoinsForNewUser,
      referralBonusXp: bonusXpForNewUser,
      referrals: []
    });

    phase = 'create-learner-session';
    setLearnerSession(res, String(newUser._id), newUser.passwordHash);
    return res.status(200).json({
      success: true,
      user: { ...(newUser.toObject ? newUser.toObject() : newUser), passwordHash: undefined, registrationEmailKey: undefined },
      referralApplied: Boolean(referredByUsername),
      referredBy: referredByUsername,
      bonusCoins: bonusCoinsForNewUser,
      bonusXp: bonusXpForNewUser
    });
  } catch (error: unknown) {
    return publicError(res, error, { operation: 'register-learner', phase });
  }
}
