import { createHash, randomBytes } from 'node:crypto';
import {
  type AddMemberRequest,
  type CreateInvitationRequest,
  type CreateWorkspaceRequest,
  type InvitationLink,
  type MemberCandidateList,
  type MemberList,
  type UpdateWorkspaceRequest,
  UserStatus,
  type Workspace,
  WorkspaceKind,
  type WorkspaceList,
  WorkspaceRole,
  WorkspaceStatus,
} from '@runvey/contracts';
import type { AuditSink } from '../auth/audit.ts';
import { isInstanceAdmin, type WorkspaceAccess } from '../auth/permissions.ts';
import type { Db } from '../db/client.ts';
import { badRequest, conflict, forbidden, notFound } from '../errors.ts';
import { InvitationRepository } from '../repositories/invitation-repository.ts';
import {
  isUniqueViolation,
  UserRepository,
  type UserRow,
} from '../repositories/user-repository.ts';
import { WorkspaceDirectory, type WorkspaceRow } from '../repositories/workspace-directory.ts';

const MAX_MEMBERS = 500;
const INVITATION_DAYS = 7;
const ROLE_ORDER: Record<WorkspaceRole, number> = { owner: 0, admin: 1, editor: 2, viewer: 3 };

const LAST_OWNER = 'A workspace needs at least one owner.';
const PERSONAL_ALONE = 'A personal workspace has no other members.';
const OWNERS_ONLY = 'Only an owner can grant or change the owner role.';

// The person acting, and their role in the workspace being changed.
export type Actor = { user: UserRow; access: WorkspaceAccess; ip?: string };

export function toWorkspace(
  row: WorkspaceRow,
  role: WorkspaceRole,
  memberCount: number,
): Workspace {
  return {
    id: row.id,
    name: row.name,
    kind: WorkspaceKind.parse(row.kind),
    description: row.description,
    status: WorkspaceStatus.parse(row.status),
    role,
    memberCount,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

// Who belongs to which workspace, and with which role. The rules:
// - instance admins create team workspaces; the creator is the first owner;
// - a workspace's owners and admins manage it; only owners grant, change or remove the owner role;
// - a workspace always keeps at least one active owner; a personal workspace has no other members;
// - removing someone takes effect on their next request, because access is checked per request.
export class WorkspaceService {
  private readonly directory: WorkspaceDirectory;
  private readonly users: UserRepository;
  private readonly invitations: InvitationRepository;
  private readonly audit: AuditSink;

  constructor(db: Db, audit: AuditSink) {
    this.directory = new WorkspaceDirectory(db);
    this.users = new UserRepository(db);
    this.invitations = new InvitationRepository(db);
    this.audit = audit;
  }

  async listMine(userId: string): Promise<WorkspaceList> {
    const rows = await this.directory.listForUser(userId);
    return {
      workspaces: rows.map((r) =>
        toWorkspace(r.workspace, WorkspaceRole.parse(r.role), r.memberCount),
      ),
    };
  }

  async create(input: CreateWorkspaceRequest, user: UserRow, ip?: string): Promise<Workspace> {
    try {
      const row = await this.directory.inTransaction(async (dir) =>
        dir.createWorkspace({
          name: input.name,
          kind: 'team',
          ownerUserId: user.id,
          description: input.description || null,
        }),
      );
      this.record('workspace.created', user, row.id, ip);
      return toWorkspace(row, 'owner', 1);
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict('A team workspace with that name already exists.');
      throw err;
    }
  }

  async update(input: UpdateWorkspaceRequest, actor: Actor): Promise<Workspace> {
    const { workspace } = actor.access;
    if (
      workspace.kind === 'personal' &&
      input.name !== undefined &&
      input.name !== workspace.name
    ) {
      throw badRequest('A personal workspace keeps its name.');
    }
    const patch: { name?: string; description?: string | null } = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.description !== undefined) patch.description = input.description || null;
    try {
      const row = (await this.directory.update(workspace.id, patch)) ?? workspace;
      this.record('workspace.updated', actor.user, workspace.id, actor.ip);
      return this.view(row, actor.access.role);
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict('A team workspace with that name already exists.');
      throw err;
    }
  }

  // Archived workspaces stay readable but refuse changes until restored. Nothing is deleted.
  async archive(actor: Actor): Promise<Workspace> {
    const { workspace } = actor.access;
    if (workspace.kind === 'personal') throw badRequest("A personal workspace can't be archived.");
    const row = (await this.directory.setStatus(workspace.id, 'archived')) ?? workspace;
    this.record('workspace.archived', actor.user, workspace.id, actor.ip);
    return this.view(row, actor.access.role);
  }

  async restore(actor: Actor): Promise<Workspace> {
    const { workspace } = actor.access;
    try {
      const row = (await this.directory.setStatus(workspace.id, 'active')) ?? workspace;
      this.record('workspace.restored', actor.user, workspace.id, actor.ip);
      return this.view(row, actor.access.role);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw conflict('An open team workspace already has that name. Rename one of them first.');
      }
      throw err;
    }
  }

  async listMembers(workspaceId: string): Promise<MemberList> {
    const rows = await this.directory.listMembers(workspaceId);
    const members = rows.map(({ membership, user }) => ({
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      email: user.email,
      role: WorkspaceRole.parse(membership.role),
      status: UserStatus.parse(user.status),
      addedAt: membership.createdAt.toISOString(),
    }));
    members.sort(
      (a, b) =>
        ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.displayName.localeCompare(b.displayName),
    );
    return { members };
  }

  async candidates(actor: Actor): Promise<MemberCandidateList> {
    this.assertTeam(actor.access.workspace);
    return { candidates: await this.directory.candidates(actor.access.workspace.id) };
  }

  async addMember(input: AddMemberRequest, actor: Actor): Promise<void> {
    const { workspace } = actor.access;
    this.assertTeam(workspace);
    if (input.role === 'owner' && actor.access.role !== 'owner') throw forbidden(OWNERS_ONLY);
    const user = await this.users.findById(input.userId);
    if (!user) throw notFound('No such account.');
    if (user.status !== 'active') throw badRequest('Only an active account can be added.');
    await this.directory.withLock(workspace.id, async (dir) => {
      if (await dir.findMembership(workspace.id, user.id)) {
        throw conflict(`${user.displayName} is already a member.`);
      }
      const counts = await dir.memberCounts([workspace.id]);
      if ((counts.get(workspace.id) ?? 0) >= MAX_MEMBERS) {
        throw badRequest(`A workspace can have at most ${MAX_MEMBERS} members.`);
      }
      await dir.addMember({
        workspaceId: workspace.id,
        userId: user.id,
        role: input.role,
        addedBy: actor.user.id,
      });
    });
    this.record('member.added', actor.user, workspace.id, actor.ip, user.id);
  }

  async setRole(userId: string, role: WorkspaceRole, actor: Actor): Promise<void> {
    const { workspace } = actor.access;
    this.assertTeam(workspace);
    await this.directory.withLock(workspace.id, async (dir) => {
      const membership = await dir.findMembership(workspace.id, userId);
      if (!membership) throw notFound('No such member.');
      if (membership.role === role) return;
      if ((membership.role === 'owner' || role === 'owner') && actor.access.role !== 'owner') {
        throw forbidden(OWNERS_ONLY);
      }
      if (membership.role === 'owner' && (await dir.activeOwnerCount(workspace.id)) <= 1) {
        throw conflict(LAST_OWNER);
      }
      await dir.setRole(workspace.id, userId, role);
    });
    this.record('member.role_changed', actor.user, workspace.id, actor.ip, userId);
  }

  async removeMember(userId: string, actor: Actor): Promise<void> {
    const { workspace } = actor.access;
    await this.directory.withLock(workspace.id, async (dir) => {
      const membership = await dir.findMembership(workspace.id, userId);
      if (!membership) throw notFound('No such member.');
      if (workspace.kind === 'personal') throw badRequest(PERSONAL_ALONE);
      if (membership.role === 'owner') {
        if (actor.access.role !== 'owner') throw forbidden(OWNERS_ONLY);
        if ((await dir.activeOwnerCount(workspace.id)) <= 1) throw conflict(LAST_OWNER);
      }
      await dir.removeMember(workspace.id, userId);
    });
    this.record('member.removed', actor.user, workspace.id, actor.ip, userId);
  }

  // A single-use link that creates an account and adds it to this workspace. Accounts are the
  // instance's business, so only an instance admin may bring in new people. No email is sent in M1:
  // the admin passes the link on.
  async createInvitation(
    input: CreateInvitationRequest,
    actor: Actor,
    baseUrl: string,
  ): Promise<InvitationLink> {
    const { workspace } = actor.access;
    if (!isInstanceAdmin(actor.user)) throw forbidden('Ask a Runvey admin to invite new people.');
    if (input.role === 'owner' && actor.access.role !== 'owner') throw forbidden(OWNERS_ONLY);
    if (input.email && (await this.users.findByLogin(input.email))) {
      throw conflict('That person already has an account. Add them as a member instead.');
    }
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + INVITATION_DAYS * 86_400_000);
    const invitation = await this.invitations.insert({
      tokenHash: createHash('sha256').update(token).digest('hex'),
      email: input.email ?? null,
      // An invitation from a personal workspace creates an account only.
      workspaceId: workspace.kind === 'team' ? workspace.id : null,
      role: input.role,
      invitedBy: actor.user.id,
      expiresAt,
    });
    this.record('invitation.created', actor.user, workspace.id, actor.ip, invitation.id);
    // The token goes in the fragment, which browsers never send to servers or in Referer headers.
    return { link: `${baseUrl}/accept-invite#token=${token}`, expiresAt: expiresAt.toISOString() };
  }

  private async view(row: WorkspaceRow, role: WorkspaceRole): Promise<Workspace> {
    const counts = await this.directory.memberCounts([row.id]);
    return toWorkspace(row, role, counts.get(row.id) ?? 0);
  }

  private assertTeam(workspace: WorkspaceRow): void {
    if (workspace.kind === 'personal') throw badRequest(PERSONAL_ALONE);
  }

  private record(
    type: string,
    actor: UserRow,
    workspaceId: string,
    ip?: string,
    targetId?: string,
  ) {
    this.audit.record({
      type,
      actorId: actor.id,
      workspaceId,
      at: new Date(),
      ...(targetId ? { targetId } : {}),
      ...(ip ? { ip } : {}),
    });
  }
}
