import { publicError } from '../_utils/errors.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAdmin, isSuperAdmin } from '../_utils/adminAccess.js';
import { isManagedRole, managedPermissions, rolePermissions } from '../_utils/adminRoles.js';
import Admin from '../_models/Admin.js';
import Learner from '../_models/Learner.js';

const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id);
const safeAdmin = (account: any) => ({
  id: String(account._id), username: account.username, email: account.email,
  displayName: account.displayName, role: account.role, status: account.status,
  permissions: rolePermissions(account.role), createdAt: account.createdAt, createdBy: account.createdBy
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const actor = await requireAdmin(req, res, 'super-admin');
    if (!actor) return;
    
    if (req.method === 'GET' && req.query?.learnerSearch !== undefined) {
      const raw = req.query.learnerSearch;
      const term = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
      if (term.length < 2 || term.length > 254) {
        return res.status(400).json({ success: false, message: 'Enter at least two characters of a learner email or username.' });
      }
      const prefix = new RegExp('^' + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const find = (emailOrUsername: string | RegExp, limit: number) => Learner.find({
        verified: { $ne: false }, $or: [{ email: emailOrUsername }, { username: emailOrUsername }]
      }).select('email username displayName').sort({ username: 1 }).limit(limit).lean();
      const [exact, partial] = await Promise.all([find(term, 2), find(prefix, 30)]);
      const candidates = [...new Map([...exact, ...partial].map(row => [String(row._id), row])).values()];
      const linked = candidates.length ? await Admin.find({ $or: [
        { learnerId: { $in: candidates.map(row => row._id) } },
        { email: { $in: candidates.map(row => row.email) } },
        { username: { $in: candidates.map(row => row.username) } }
      ] }).collation({ locale: 'en', strength: 2 }).select('email username learnerId').lean() : [];
      const existingIds = new Set(linked.map(row => String(row.learnerId)));
      const existingEmails = new Set(linked.map(row => row.email?.toLowerCase()));
      const existingNames = new Set(linked.map(row => row.username?.toLowerCase()));
      const learners = candidates.filter(row => !existingIds.has(String(row._id)) &&
        !existingEmails.has(row.email.toLowerCase()) && !existingNames.has(row.username.toLowerCase()))
        .sort((a, b) => Number(b.email === term || b.username === term) - Number(a.email === term || a.username === term))
        .slice(0, 10).map(row => ({ id: String(row._id), email: row.email, username: row.username, displayName: row.displayName }));
      return res.status(200).json({ success: true, learners });
    }

    if (req.method === 'GET') {
      const admins = await Admin.find({}, '-passwordHash -recoveryPhrase').sort({ createdAt: 1 });
      return res.status(200).json({ success: true, admins: admins.map(safeAdmin) });
    }
    
    if (req.method === 'POST') {
      const { learnerId, role } = req.body ?? {};
      if (!isManagedRole(role) || !validId(learnerId)) {
        return res.status(400).json({ success: false, message: 'Select a learner from the search results and choose a role.' });
      }
      const learner = await Learner.findById(learnerId);
      if (!learner || learner.verified === false) return res.status(404).json({ success: false, message: 'Active learner account not found.' });
      const identities = { $or: [{ learnerId: learner._id }, { email: learner.email }, { username: learner.username }] };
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
    if (error?.code === 11000 && req.method === 'POST') {
      return res.status(409).json({ success: false, message: 'This account already has an instructor profile.' });
    }
    return publicError(res, error);
  }
}
