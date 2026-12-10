import { publicError } from '../_utils/errors.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAdmin, isSuperAdmin } from '../_utils/adminAccess.js';
import { isManagedRole, managedPermissions } from '../_utils/adminRoles.js';
import Admin from '../_models/Admin.js';
import Learner from '../_models/Learner.js';

const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id);
const safeAdmin = (account: any) => ({
  id: String(account._id), username: account.username, email: account.email,
  displayName: account.displayName, role: account.role, status: account.status,
  permissions: account.permissions, createdAt: account.createdAt, createdBy: account.createdBy
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const actor = await requireAdmin(req, res, 'super-admin');
    if (!actor) return;
    
    if (req.method === 'GET') {
      const admins = await Admin.find({}, '-passwordHash -recoveryPhrase').sort({ createdAt: 1 });
      return res.status(200).json({ success: true, admins: admins.map(safeAdmin) });
    }
    
    if (req.method === 'POST') {
      const { identifier, role } = req.body ?? {};
      if (!isManagedRole(role) || typeof identifier !== 'string' || !identifier.trim() || identifier.length > 254) {
        return res.status(400).json({ success: false, message: 'Enter a learner email or username and choose a role.' });
      }
      const value = identifier.trim().toLowerCase();
      const learner = await Learner.findOne({ $or: [{ email: value }, { username: value }] })
        .collation({ locale: 'en', strength: 2 });
      if (!learner || learner.verified === false) return res.status(404).json({ success: false, message: 'Active learner account not found.' });
      const identities = { $or: [{ email: learner.email }, { username: learner.username }] };
      if (await Admin.findOne(identities).collation({ locale: 'en', strength: 2 })) {
        return res.status(409).json({ success: false, message: 'This account already has an instructor profile. Change its role in the list.' });
      }
      const admin = await Admin.create({
        learnerId: learner._id, username: learner.username, email: learner.email, displayName: learner.displayName,
        role, permissions: managedPermissions(role),
        status: 'active', createdBy: actor.username
      });
      return res.status(201).json({ success: true, admin: safeAdmin(admin) });
    }

    if (req.method === 'PUT') {
      const { id, role, status } = req.body ?? {};
      if (!validId(id) || (role === undefined && status === undefined) ||
          (role !== undefined && !isManagedRole(role)) || (status !== undefined && !['active', 'suspended'].includes(status))) {
        return res.status(400).json({ success: false, message: 'Choose a valid instructor role or account status.' });
      }
      const target = await Admin.findById(id);
      if (!target) return res.status(404).json({ success: false, message: 'Instructor account not found.' });
      if (isSuperAdmin(target.role) || target.username === 'admin') {
        return res.status(403).json({ success: false, message: 'The Super Admin account is protected.' });
      }
      const updates = {
        ...(isManagedRole(role) ? { role, permissions: managedPermissions(role) } : {}),
        ...(status !== undefined ? { status } : {})
      };
      const admin = await Admin.findOneAndUpdate({ _id: id, role: { $nin: ['super-admin', 'super_admin'] } },
        { $set: updates }, { new: true, runValidators: true });
      if (!admin) return res.status(409).json({ success: false, message: 'The account changed. Refresh and try again.' });
      return res.status(200).json({ success: true, admin: safeAdmin(admin) });
    }


    if (req.method === 'DELETE') {
      const { id } = req.query;
      if (!validId(id)) return res.status(400).json({ success: false, message: 'Invalid instructor account.' });
      const target = await Admin.findById(id);
      if (target && (target.role === 'super_admin' || target.role === 'super-admin' || target.username.toLowerCase() === 'admin' || target.email?.toLowerCase() === 'uzooejims@gmail.com' || target._id.toString() === 'admin_master_1')) {
        return res.status(403).json({ success: false, message: 'Super Admin accounts cannot be deleted.' });
      }
      await Admin.findByIdAndDelete(id);
      return res.status(200).json({ success: true, message: 'Admin deleted' });
    }
    
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  } catch (error: any) {
    return publicError(res, error);
  }
}
