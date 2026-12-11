const departments = ['sub-admin', 'examiner', 'moderator'] as const;
type ManagedRole = typeof departments[number];

export const isSuperAdmin = (role: unknown) => role === 'super-admin' || role === 'super_admin';

export function isManagedRole(role: unknown): role is ManagedRole {
  return typeof role === 'string' && departments.some(value => value === role);
}

export function rolePermissions(role: unknown) {
  const owner = isSuperAdmin(role);
  const manager = role === 'sub-admin';
  return {
    canEditBranding: owner, canManageTabs: owner, canManageDatabases: owner || manager,
    canManageQuestions: owner || manager || role === 'examiner',
    canViewLearnerData: owner || manager,
    canViewFeedback: owner || manager || role === 'moderator',
    canExportData: owner || manager, canManageSubAdmins: owner, canResetSystem: owner
  };
}

export const managedPermissions = rolePermissions;
