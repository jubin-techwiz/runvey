import { z } from 'zod';

// A member's role in one workspace, from most to least rights.
export const WorkspaceRole = z
  .enum(['owner', 'admin', 'editor', 'viewer'])
  .meta({ id: 'WorkspaceRole' });
export type WorkspaceRole = z.infer<typeof WorkspaceRole>;

export const WorkspaceKind = z.enum(['personal', 'team']).meta({ id: 'WorkspaceKind' });
export type WorkspaceKind = z.infer<typeof WorkspaceKind>;

export const WorkspaceStatus = z.enum(['active', 'archived']).meta({ id: 'WorkspaceStatus' });
export type WorkspaceStatus = z.infer<typeof WorkspaceStatus>;

// The request header that names the workspace a call is for. Without it: the caller's personal one.
export const WORKSPACE_HEADER = 'x-runvey-workspace';

export const WorkspaceName = z
  .string()
  .transform((v) => v.replace(/\s+/g, ' ').trim())
  .pipe(
    z
      .string()
      .min(1, 'Give the workspace a name.')
      .max(80, 'Use at most 80 characters for the name.'),
  );
export const WorkspaceDescription = z
  .string()
  .trim()
  .max(500, 'Use at most 500 characters for the description.');

export const Workspace = z
  .object({
    id: z.string(),
    name: z.string(),
    kind: WorkspaceKind,
    description: z.string().nullable(),
    status: WorkspaceStatus,
    // The caller's role in it.
    role: WorkspaceRole,
    memberCount: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
    archivedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'Workspace' });
export type Workspace = z.infer<typeof Workspace>;

export const WorkspaceList = z
  .object({ workspaces: z.array(Workspace) })
  .meta({ id: 'WorkspaceList' });
export type WorkspaceList = z.infer<typeof WorkspaceList>;

export const CreateWorkspaceRequest = z
  .object({ name: WorkspaceName, description: WorkspaceDescription.optional() })
  .meta({ id: 'CreateWorkspaceRequest' });
export type CreateWorkspaceRequest = z.infer<typeof CreateWorkspaceRequest>;

export const UpdateWorkspaceRequest = z
  .object({
    name: WorkspaceName.optional(),
    description: WorkspaceDescription.nullable().optional(),
  })
  .meta({ id: 'UpdateWorkspaceRequest' });
export type UpdateWorkspaceRequest = z.infer<typeof UpdateWorkspaceRequest>;

export const UserStatus = z.enum(['active', 'disabled']).meta({ id: 'UserStatus' });
export type UserStatus = z.infer<typeof UserStatus>;

export const Member = z
  .object({
    userId: z.string(),
    username: z.string(),
    displayName: z.string(),
    email: z.string().nullable(),
    role: WorkspaceRole,
    status: UserStatus,
    addedAt: z.iso.datetime(),
  })
  .meta({ id: 'Member' });
export type Member = z.infer<typeof Member>;

export const MemberList = z.object({ members: z.array(Member) }).meta({ id: 'MemberList' });
export type MemberList = z.infer<typeof MemberList>;

// Active accounts that could be added to a workspace. No emails: workspace admins see names only.
export const MemberCandidateList = z
  .object({
    candidates: z.array(
      z.object({ id: z.string(), username: z.string(), displayName: z.string() }),
    ),
  })
  .meta({ id: 'MemberCandidateList' });
export type MemberCandidateList = z.infer<typeof MemberCandidateList>;

export const AddMemberRequest = z
  .object({ userId: z.string().min(1).max(64), role: WorkspaceRole })
  .meta({ id: 'AddMemberRequest' });
export type AddMemberRequest = z.infer<typeof AddMemberRequest>;

export const SetMemberRoleRequest = z
  .object({ role: WorkspaceRole })
  .meta({ id: 'SetMemberRoleRequest' });
export type SetMemberRoleRequest = z.infer<typeof SetMemberRoleRequest>;

export const CreateInvitationRequest = z
  .object({ email: z.email().max(254).optional(), role: WorkspaceRole })
  .meta({ id: 'CreateInvitationRequest' });
export type CreateInvitationRequest = z.infer<typeof CreateInvitationRequest>;

// The link to give the person. Shown once: Runvey keeps only a hash of its token.
export const InvitationLink = z
  .object({ link: z.url(), expiresAt: z.iso.datetime() })
  .meta({ id: 'InvitationLink' });
export type InvitationLink = z.infer<typeof InvitationLink>;
