import { publicError } from './_utils/errors.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import connectToDatabase from './_utils/db.js';
import SiteConfig from './_models/SiteConfig.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Prevent aggressive edge and browser caching
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  try {
    await connectToDatabase();
    if (req.method === 'GET') {
      let config = await SiteConfig.findOne();
      if (!config) {
        config = await SiteConfig.create({});
      }
      return res.status(200).json({ success: true, config });
    }
    if (req.method === 'PUT') {
      const config = await SiteConfig.findOneAndUpdate({}, req.body, { new: true, upsert: true });
      return res.status(200).json({ success: true, config });
    }
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  } catch (error: any) {
    return publicError(res, error);
  }
}
