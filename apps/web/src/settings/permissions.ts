import type { AuthUser, Workspace } from '@runvey/contracts';

// What the UI offers; the server decides. These only hide controls that would be refused.
export const canManageWorkspace = (w: Workspace | null) =>
  w !== null && (w.role === 'owner' || w.role === 'admin');
export const isInstanceAdmin = (u: AuthUser | null) =>
  u !== null && (u.instanceRole === 'owner' || u.instanceRole === 'admin');
