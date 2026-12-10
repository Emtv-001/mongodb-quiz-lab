const departments = ['sub-admin', 'examiner', 'moderator'] as const;
type ManagedRole = typeof departments[number];

export function isManagedRole(role: unknown): role is ManagedRole {
  return typeof role === 'string' && departments.some(value => value === role);
}

export function managedPermissions(role: ManagedRole) {
  const manager = role === 'sub-admin';
  return {
    canEditBranding: manager, canManageTabs: manager, canManageDatabases: manager,
    canManageQuestions: manager || role === 'examiner', canViewLearnerData: true,
    canExportData: manager, canManageSubAdmins: false, canResetSystem: false
  };
}
