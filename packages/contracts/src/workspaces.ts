import { z } from 'zod';

// A member's role in one workspace, from most to least rights.
export const WorkspaceRole = z
  .enum(['owner', 'admin', 'editor', 'viewer'])
  .meta({ id: 'WorkspaceRole' });
export type WorkspaceRole = z.infer<typeof WorkspaceRole>;
