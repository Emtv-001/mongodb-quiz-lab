import { publicError } from './_utils/errors.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import connectToDatabase from './_utils/db.js';
import Feedback from './_models/Feedback.js';
import { requireAdmin, isSuperAdmin } from './_utils/adminAccess.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const admin = await requireAdmin(req, res, 'canViewFeedback');
      if (!admin) return;
      const includeSender = isSuperAdmin(admin.role);
      const entries = await Feedback.find().select(includeSender ? 'type message createdAt senderPseudonym senderFingerprint' : 'type message createdAt')
        .sort({ createdAt: -1, _id: -1 }).lean();
      const feedback = entries.map(({ _id, type, message, createdAt, senderPseudonym, senderFingerprint }) => ({
        id: String(_id), type, message, createdAt,
        ...(includeSender ? { senderPseudonym, senderFingerprint } : {})
      }));
      return res.status(200).json({ success: true, feedback });
    }
    if (req.method === 'POST') {
      const { type, message, senderFingerprint, senderPseudonym } = req.body ?? {};
      if (!['complaint', 'suggestion'].includes(type) || typeof message !== 'string' || message.trim().length < 10 || message.length > 10000 || typeof senderFingerprint !== 'string' || !senderFingerprint || typeof senderPseudonym !== 'string' || !senderPseudonym) {
        return res.status(400).json({ success: false, message: 'Invalid feedback.' });
      }
      await connectToDatabase();
      const newFeedback = await Feedback.create({ type, message: message.trim(), senderFingerprint, senderPseudonym });
      return res.status(200).json({ success: true, message: 'Your feedback has been submitted successfully.', feedback: newFeedback });
    }
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  } catch (error: any) {
    return publicError(res, error);
  }
}
