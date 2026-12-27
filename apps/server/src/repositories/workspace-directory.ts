import type { WorkspaceRole } from '@runvey/contracts';
import { and, asc, count, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { memberships, users, workspaces } from '../db/schema/index.ts';

export type WorkspaceRow = typeof workspaces.$inferSelect;
export type MembershipRow = typeof memberships.$inferSelect;
export type MemberRow = {
  membership: MembershipRow;
  user: Pick<typeof users.$inferSelect, 'id' | 'username' | 'displayName' | 'email' | 'status'>;
};

const memberUserColumns = {
  id: users.id,
  username: users.username,
  displayName: users.displayName,
  email: users.email,
  status: users.status,
};

// Workspaces and who belongs to them. Instance-level, not a WorkspaceRepository: these rows decide
// which workspace context a request gets, so they are read before one exists.
export class WorkspaceDirectory {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  // Runs fn in a transaction holding a lock on the workspace row, so member changes to one workspace
  // happen one at a time (two "remove owner" requests can't both pass the last-owner check).
  async withLock<R>(
    workspaceId: string,
    fn: (dir: WorkspaceDirectory, workspace: WorkspaceRow | undefined) => Promise<R>,
  ): Promise<R> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId))
        .for('update');
      return fn(new WorkspaceDirectory(tx), rows[0]);
    });
  }

  async inTransaction<R>(fn: (dir: WorkspaceDirectory) => Promise<R>): Promise<R> {
    return this.db.transaction(async (tx) => fn(new WorkspaceDirectory(tx)));
  }

  async createWorkspace(values: {
    name: string;
    kind: 'personal' | 'team';
    ownerUserId: string;
    description?: string | null;
  }): Promise<WorkspaceRow> {
    const rows = await this.db
      .insert(workspaces)
      .values({ id: crypto.randomUUID(), ...values })
      .returning();
    const workspace = rows[0];
    if (!workspace) throw new Error('insert returned no row');
    await this.addMember({
      workspaceId: workspace.id,
      userId: values.ownerUserId,
      role: 'owner',
      addedBy: values.ownerUserId,
    });
    return workspace;
  }

  async findById(id: string): Promise<WorkspaceRow | undefined> {
    const rows = await this.db.select().from(workspaces).where(eq(workspaces.id, id)).limit(1);
    return rows[0];
  }

  async personalOf(userId: string): Promise<WorkspaceRow | undefined> {
    const rows = await this.db
      .select()
      .from(workspaces)
      .where(and(eq(workspaces.ownerUserId, userId), eq(workspaces.kind, 'personal')))
      .limit(1);
    return rows[0];
  }

  // The workspace and the user's role in it, when they are a member.
  async access(
    userId: string,
    workspaceId: string,
  ): Promise<{ workspace: WorkspaceRow; role: string } | undefined> {
    const rows = await this.db
      .select({ workspace: workspaces, role: memberships.role })
      .from(memberships)
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
      .where(and(eq(memberships.userId, userId), eq(memberships.workspaceId, workspaceId)))
      .limit(1);
    return rows[0];
  }

  // The user's workspaces with their role and member counts: personal first, then teams by name.
  async listForUser(userId: string) {
    const mine = await this.db
      .select({ workspace: workspaces, role: memberships.role })
      .from(memberships)
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
      .where(eq(memberships.userId, userId))
      .orderBy(sql`${workspaces.kind} = 'team'`, asc(sql`lower(${workspaces.name})`));
    const counts = await this.memberCounts(mine.map((m) => m.workspace.id));
    return mine.map((m) => ({ ...m, memberCount: counts.get(m.workspace.id) ?? 0 }));
  }

  async memberCounts(workspaceIds: string[]): Promise<Map<string, number>> {
    if (workspaceIds.length === 0) return new Map();
    const rows = await this.db
      .select({ workspaceId: memberships.workspaceId, n: count() })
      .from(memberships)
      .where(inArray(memberships.workspaceId, workspaceIds))
      .groupBy(memberships.workspaceId);
    return new Map(rows.map((r) => [r.workspaceId, r.n]));
  }

  async update(
    id: string,
    patch: { name?: string; description?: string | null },
  ): Promise<WorkspaceRow | undefined> {
    const rows = await this.db
      .update(workspaces)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(workspaces.id, id))
      .returning();
    return rows[0];
  }

  async setStatus(id: string, status: 'active' | 'archived'): Promise<WorkspaceRow | undefined> {
    const rows = await this.db
      .update(workspaces)
      .set({ status, archivedAt: status === 'archived' ? new Date() : null, updatedAt: new Date() })
      .where(eq(workspaces.id, id))
      .returning();
    return rows[0];
  }

  async listMembers(workspaceId: string): Promise<MemberRow[]> {
    return this.db
      .select({ membership: memberships, user: memberUserColumns })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.workspaceId, workspaceId));
  }

  async findMembership(workspaceId: string, userId: string): Promise<MembershipRow | undefined> {
    const rows = await this.db
      .select()
      .from(memberships)
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)))
      .limit(1);
    return rows[0];
  }

  async addMember(values: {
    workspaceId: string;
    userId: string;
    role: WorkspaceRole;
    addedBy: string | null;
  }) {
    await this.db.insert(memberships).values({ id: crypto.randomUUID(), ...values });
  }

  async setRole(workspaceId: string, userId: string, role: WorkspaceRole): Promise<void> {
    await this.db
      .update(memberships)
      .set({ role, updatedAt: new Date() })
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
  }

  async removeMember(workspaceId: string, userId: string): Promise<boolean> {
    const rows = await this.db
      .delete(memberships)
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)))
      .returning({ id: memberships.id });
    return rows.length > 0;
  }

  // Owners whose accounts are active: the ones who can still manage the workspace.
  async activeOwnerCount(workspaceId: string): Promise<number> {
    const rows = await this.db
      .select({ n: count() })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.workspaceId, workspaceId),
          eq(memberships.role, 'owner'),
          eq(users.status, 'active'),
        ),
      );
    return rows[0]?.n ?? 0;
  }

  // Active accounts that are not members of the workspace yet.
  async candidates(workspaceId: string) {
    const current = this.db
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(eq(memberships.workspaceId, workspaceId));
    return this.db
      .select({ id: users.id, username: users.username, displayName: users.displayName })
      .from(users)
      .where(and(eq(users.status, 'active'), notInArray(users.id, current)))
      .orderBy(asc(sql`lower(${users.displayName})`));
  }
}
