import type { VercelRequest, VercelResponse } from '@vercel/node';
import adminsHandler from './_admins.js';
import invitesHandler from './_invites.js';
import logsHandler from './_logs.js';
import statementsHandler from './_statements.js';
import usersHandler from './_users.js';
import databasesHandler from './_databases.js';
import analyticsHandler from './_analytics.js';
import { requireAdmin } from '../_utils/adminAccess.js';
import { clearAnalyticsSession } from '../_utils/analyticsSession.js';
import { publicError } from '../_utils/errors.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const { action } = req.query;
  if (action === 'session') {
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).end();
    if (req.method === 'DELETE') {
      clearAnalyticsSession(res);
      return res.status(204).end();
    }
    if (req.method !== 'GET') return res.status(405).end();
    try {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const { _id, username, displayName, email, role, permissions, status, createdAt, createdBy, lastActive } = admin;
      return res.status(200).json({ success: true, user: {
        id: String(_id), username, displayName, email, role, permissions, status: status || 'active', createdAt, createdBy, lastActive
      } });
    } catch (error) {
      return publicError(res, error);
    }
  }
  
  if (action === 'admins') return adminsHandler(req, res);
  if (action === 'invites') return invitesHandler(req, res);
  if (action === 'logs') return logsHandler(req, res);
  if (action === 'statements') return statementsHandler(req, res);
  if (action === 'users') return usersHandler(req, res);
  if (action === 'databases') return databasesHandler(req, res);
  if (action === 'analytics') return analyticsHandler(req, res);

  return res.status(404).json({ success: false, message: 'Route not found' });
}
