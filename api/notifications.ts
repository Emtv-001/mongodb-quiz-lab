import { publicError } from './_utils/errors.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import connectToDatabase from './_utils/db.js';
import Notification from './_models/Notification.js';
import Admin from './_models/Admin.js';
import Feedback from './_models/Feedback.js';
import Statement from './_models/Statement.js';
import { requireAdmin } from './_utils/adminAccess.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    res.setHeader('Cache-Control', 'no-store');
    if (req.query.view === 'unread' && (req.method === 'GET' || req.method === 'PATCH')) {
      const admin = await requireAdmin(req, res, 'super-admin');
      if (!admin) return;
      const now = new Date();
      if (req.method === 'PATCH') {
        const section = req.body?.section;
        if (section !== 'feedback' && section !== 'statements') return res.status(400).json({ success: false });
        await Admin.updateOne({ _id: admin._id }, { $max: { [section === 'feedback' ? 'feedbackSeenAt' : 'statementsSeenAt']: now } });
      }
      await Promise.all(['feedbackSeenAt', 'statementsSeenAt'].map(field =>
        Admin.updateOne({ _id: admin._id, [field]: { $exists: false } }, { $set: { [field]: now } })
      ));
      const seen = await Admin.findById(admin._id).select('feedbackSeenAt statementsSeenAt').lean();
      const [feedback, statements] = await Promise.all([
        Feedback.countDocuments({ createdAt: { $gt: seen?.feedbackSeenAt ?? now } }),
        Statement.countDocuments({ deletedAt: { $gt: seen?.statementsSeenAt ?? now } })
      ]);
      return res.status(200).json({ success: true, feedback, statements });
    }
    const management = req.method === 'GET' && req.query.view === 'manage';
    const adminPopup = (req.method === 'GET' && req.query.audience === 'admins' && !management) || req.method === 'PATCH';
    const publicRead = req.method === 'GET' && !management && !adminPopup;
    const admin = publicRead ? null : await requireAdmin(req, res, adminPopup ? undefined : 'super-admin');
    if (publicRead) await connectToDatabase();
    else if (!admin) return;
    
    if (req.method === 'GET') {
      const { audience } = req.query;
      const filter: any = {};
      
      if (!management) filter.audience = { $in: ['all', audience === 'admins' ? 'admins' : 'learners'] };
      if (adminPopup && admin) {
        // Old dismissals only existed in a browser. Begin tracking at the first server-backed check.
        const startedAt = new Date();
        await Admin.updateOne({ _id: admin._id, notificationsStartedAt: { $exists: false } }, { $set: { notificationsStartedAt: startedAt } });
        const state = await Admin.findById(admin._id).select('notificationsStartedAt dismissedNotificationIds').lean();
        filter.createdAt = { $gte: state?.notificationsStartedAt ?? startedAt };
        filter._id = { $nin: state?.dismissedNotificationIds ?? [] };
        filter.showPopup = true;
      }
      
      // Only fetch notifications that haven't expired, or have no expiration
      filter.$or = [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date() } }, { expiresAt: null }];

      const notifications = await Notification.find(filter).sort({ createdAt: -1 }).limit(10);
      return res.status(200).json({ success: true, notifications });
    }
    if (req.method === 'PATCH' && admin) {
      const { id } = req.body ?? {};
      if (typeof id !== 'string' || !/^[a-f0-9]{24}$/i.test(id)) return res.status(400).json({ success: false });
      const notice = await Notification.exists({ _id: id, audience: { $in: ['all', 'admins'] }, showPopup: true });
      if (!notice) return res.status(404).json({ success: false });
      await Admin.updateOne({ _id: admin._id }, { $addToSet: { dismissedNotificationIds: notice._id } });
      return res.status(204).end();
    }
    
    if (req.method === 'POST') {
      const notification = await Notification.create(req.body);
      return res.status(200).json({ success: true, notification });
    }

    if (req.method === 'DELETE') {
      const { id } = req.query;
      await Notification.findByIdAndDelete(id);
      return res.status(200).json({ success: true, message: 'Deleted' });
    }
    
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  } catch (error: any) {
    return publicError(res, error);
  }
}
