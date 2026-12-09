import { publicError } from '../_utils/errors.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAdmin } from '../_utils/adminAccess.js';
import AuditLog from '../_models/AuditLog.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const admin = await requireAdmin(req, res, req.method === 'GET' ? 'super-admin' : undefined);
    if (!admin) return;
    
    if (req.method === 'GET') {
      const logs = await AuditLog.find().sort({ _id: -1 }).limit(100);
      return res.status(200).json({ success: true, logs });
    }
    
    if (req.method === 'POST') {
      const { action, category, details } = req.body ?? {};
      if (![action, category, details].every(value => typeof value === 'string' && value.length <= 2000)) {
        return res.status(400).json({ success: false, message: 'Invalid audit event.' });
      }
      const log = await AuditLog.create({ action, category, details, adminUsername: admin.username, timestamp: new Date() });
      return res.status(200).json({ success: true, log });
    }
    
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  } catch (error: any) {
    return publicError(res, error);
  }
}
