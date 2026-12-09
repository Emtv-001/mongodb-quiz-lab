import { publicError } from '../_utils/errors.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import connectToDatabase from '../_utils/db.js';
import { requireAdmin } from '../_utils/adminAccess.js';
import AdminInvite from '../_models/AdminInvite.js';
import Admin from '../_models/Admin.js';
import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const accepting = req.method === 'POST' && req.body?.action === 'accept';
    const admin = accepting ? null : await requireAdmin(req, res, 'super-admin');
    if (accepting) await connectToDatabase();
    else if (!admin) return;
    
    if (req.method === 'GET') {
      // Repair legacy acceptances whose follow-up invite deletion failed.
      const pending = await AdminInvite.find({ status: 'pending' });
      for (const invite of pending) {
        const admin = await Admin.findOne({ recoveryPhrase: invite.recoveryPhrase, role: invite.role, createdBy: invite.createdBy });
        if (admin) await AdminInvite.updateOne({ _id: invite._id, status: 'pending' }, { $set: { status: 'accepted', acceptedBy: admin._id, acceptedAt: admin.createdAt } });
      }
      const invites = await AdminInvite.find().select('-recoveryPhrase').sort({ createdAt: -1 });
      return res.status(200).json({ success: true, invites });
    }
    
    if (req.method === 'POST') {
      if (req.body?.action === 'accept') {
        const { invitationCode, username, email, displayName, passwordHash } = req.body;
        if (typeof invitationCode !== 'string' || typeof username !== 'string' || !username.trim() || typeof email !== 'string' || !email.includes('@') || typeof passwordHash !== 'string' || !passwordHash) {
          return res.status(400).json({ success: false, message: 'Invalid invitation registration.' });
        }
        const session = await mongoose.startSession();
        let user: any;
        try {
          await session.withTransaction(async () => {
            const invite = await AdminInvite.findOneAndUpdate({ invitationCode: invitationCode.trim().toUpperCase(), status: 'pending', expiresAt: { $gt: Date.now() } }, { $set: { status: 'accepted', acceptedAt: new Date() } }, { new: true, session });
            if (!invite) throw new Error('Invitation is expired or has already been used.');
            [user] = await Admin.create([{
              username: username.trim().toLowerCase(), email: email.trim().toLowerCase(),
              displayName: typeof displayName === 'string' && displayName.trim() ? displayName.trim() : username.trim(),
              passwordHash, passwordVersion: req.body.passwordVersion === 'sha256-v2' ? 'sha256-v2' : 'legacy', recoveryPhrase: invite.recoveryPhrase, role: invite.role,
              permissions: invite.permissions, status: 'active', createdBy: invite.createdBy
            }], { session });
            await AdminInvite.updateOne({ _id: invite._id }, { $set: { acceptedBy: user._id } }, { session });
          });
          const safeUser = user.toObject ? user.toObject() : { ...user };
          delete safeUser.passwordHash;
          return res.status(200).json({ success: true, user: safeUser });
        } finally { await session.endSession(); }
      }
      const { role, permissions } = req.body ?? {};
      if (!['sub-admin', 'examiner', 'moderator'].includes(role) || !permissions || typeof permissions !== 'object') {
        return res.status(400).json({ success: false, message: 'Choose a valid role and permissions.' });
      }
      const invite = await AdminInvite.create({
        role, permissions,
        invitationCode: 'INV-' + randomBytes(12).toString('hex').toUpperCase(),
        recoveryPhrase: 'REC-' + randomBytes(12).toString('hex').toUpperCase().match(/.{6}/g)!.join('-'),
        createdBy: admin.username,
        expiresAt: Date.now() + 7 * 86400000
      });
      return res.status(200).json({ success: true, invite });
    }
    
    if (req.method === 'DELETE') {
      const { id } = req.query;
      await AdminInvite.findByIdAndDelete(id);
      return res.status(200).json({ success: true, message: 'Invite revoked' });
    }
    
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  } catch (error: any) {
    return publicError(res, error);
  }
}
