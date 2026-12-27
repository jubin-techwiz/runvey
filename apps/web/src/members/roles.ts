import type { WorkspaceRole } from '@runvey/contracts';

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  editor: 'Editor',
  viewer: 'Viewer',
};

// Only an owner can grant the owner role, so others are not offered it.
export const rolesFor = (myRole: WorkspaceRole): WorkspaceRole[] =>
  myRole === 'owner' ? ['owner', 'admin', 'editor', 'viewer'] : ['admin', 'editor', 'viewer'];
