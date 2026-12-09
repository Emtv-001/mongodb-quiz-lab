import { publicError } from './_utils/errors.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import connectToDatabase from './_utils/db.js';
import SiteConfig from './_models/SiteConfig.js';
import { requireAdmin, isSuperAdmin } from './_utils/adminAccess.js';

const branding = ['siteName', 'siteSubtitle', 'brandName', 'logoType', 'logoValue', 'accentColor', 'footerText'];
const tabs = ['enabledTabs', 'customTabLabels'];
const publicFields = [...branding, ...tabs, 'maintenanceMode'];
const pick = (source: Record<string, unknown>, fields: string[]) =>
  Object.fromEntries(fields.filter(field => Object.hasOwn(source, field)).map(field => [field, source[field]]));

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Prevent aggressive edge and browser caching
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  try {
    if (req.method === 'GET') {
      await connectToDatabase();
      const config = await SiteConfig.findOne().select(publicFields.join(' ')).lean();
      return res.status(200).json({ success: true, config: pick(config ?? {}, publicFields) });
    }
    if (req.method === 'PUT') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const fields = isSuperAdmin(admin.role) ? publicFields : [
        ...(admin.permissions?.canEditBranding === true ? branding : []),
        ...(admin.permissions?.canManageTabs === true ? tabs : [])
      ];
      if (!fields.length) return res.status(403).json({ success: false, message: 'Site settings permission required.' });
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        return res.status(400).json({ success: false, message: 'Invalid site settings.' });
      }
      const updates = pick(req.body, fields);
      if (isSuperAdmin(admin.role) && typeof req.body.geminiApiKey === 'string' && req.body.geminiApiKey.trim()) {
        const key = req.body.geminiApiKey.trim();
        if (key.length > 200) return res.status(400).json({ success: false, message: 'Invalid Gemini key.' });
        updates.geminiApiKey = key;
      }
      const config = await SiteConfig.findOneAndUpdate({}, { $set: updates }, { new: true, upsert: true, runValidators: true }).lean();
      return res.status(200).json({ success: true, config: pick(config ?? {}, publicFields) });
    }
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  } catch (error: any) {
    return publicError(res, error);
  }
}
