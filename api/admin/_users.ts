import { publicError } from '../_utils/errors.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAdmin } from '../_utils/adminAccess.js';
import Learner from '../_models/Learner.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (!await requireAdmin(req, res, req.method === 'GET' ? 'canViewLearnerData' : 'super-admin')) return;
    
    if (req.method === 'GET') {
      const usersRaw = await Learner.aggregate([
        {
          $lookup: {
            from: "progresses",
            localField: "_id",
            foreignField: "learnerId",
            as: "progressData"
          }
        },
        {
          $unwind: {
            path: "$progressData",
            preserveNullAndEmptyArrays: true
          }
        },
        { $sort: { xp: -1 } },
        { $project: { passwordHash: 0, recoveryPhrase: 0 } }
      ]);
      
      return res.status(200).json({ success: true, users: usersRaw });
    }
    
    if (req.method === 'DELETE') {
      const { id } = req.query;
      if (!id) return res.status(400).json({ success: false, message: 'Missing user id' });
      
      await Learner.findByIdAndDelete(id);
      return res.status(200).json({ success: true, message: 'User deleted' });
    }
    
    if (req.method === 'PUT') {
      const { id, updates } = req.body;
      if (!id || !updates) return res.status(400).json({ success: false, message: 'Invalid payload' });
      
      // Prevent updating sensitive fields via basic PUT
      delete updates.passwordHash;
      delete updates.recoveryPhrase;
      
      const user = await Learner.findByIdAndUpdate(id, { $set: updates }, { new: true });
      return res.status(200).json({ success: true, user });
    }

    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  } catch (error: any) {

    return publicError(res, error);
  }
}
