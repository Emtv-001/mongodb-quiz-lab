import { publicError } from './_utils/errors.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import connectToDatabase from './_utils/db.js';
import Notification from './_models/Notification.js';
import { requireAdmin } from './_utils/adminAccess.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method === 'GET' && req.query.audience !== 'admins') await connectToDatabase();
    else if (!await requireAdmin(req, res, req.method === 'GET' ? undefined : 'super-admin')) return;
    
    if (req.method === 'GET') {
      const { audience } = req.query;
      const filter: any = {};
      
      filter.audience = { $in: ['all', audience === 'admins' ? 'admins' : 'learners'] };
      
      // Only fetch notifications that haven't expired, or have no expiration
      filter.$or = [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date() } }, { expiresAt: null }];

      const notifications = await Notification.find(filter).sort({ createdAt: -1 }).limit(10);
      return res.status(200).json({ success: true, notifications });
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
