import { asc, eq, sql } from 'drizzle-orm';
import { currentContext } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';
import { apiTokens, users, workspaces } from '../db/schema/index.ts';
import { type NewRow, WorkspaceRepository } from './workspace-repository.ts';

export type ApiTokenRow = typeof apiTokens.$inferSelect;
export type ApiTokenListRow = ApiTokenRow & { createdByName: string | null };
export type TokenCandidate = ApiTokenRow & { workspaceStatus: string };
export type ApiTokenValues = Omit<typeof apiTokens.$inferInsert, 'workspaceId'>;

function assertSystem(what: string) {
  if (currentContext()?.kind !== 'system') {
    throw new Error(`${what} touches every workspace: call it inside asSystem().`);
  }
}

// API tokens of the current workspace, and the lookup a presented token needs (before any
// workspace is known).
export class ApiTokenRepository extends WorkspaceRepository<typeof apiTokens> {
  constructor(db: Db) {
    super(db, apiTokens);
  }

  async list(): Promise<ApiTokenListRow[]> {
    const rows = await this.db
      .select({ token: apiTokens, createdByName: users.displayName })
      .from(apiTokens)
      .leftJoin(users, eq(users.id, apiTokens.createdBy))
      .where(this.scope())
      .orderBy(asc(apiTokens.createdAt));
    return rows.map((r) => ({ ...r.token, createdByName: r.createdByName }));
  }

  create(values: ApiTokenValues): Promise<ApiTokenRow> {
    return this.insert(values as NewRow<typeof apiTokens>);
  }

  async withCreator(row: ApiTokenRow): Promise<ApiTokenListRow> {
    const [user] = row.createdBy
      ? await this.db
          .select({ name: users.displayName })
          .from(users)
          .where(eq(users.id, row.createdBy))
      : [];
    return { ...row, createdByName: user?.name ?? null };
  }

  async count(): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(apiTokens)
      .where(this.scope());
    return row?.n ?? 0;
  }

  // Tokens with this prefix in any workspace, with their workspace's status (system context).
  async candidatesAcrossWorkspaces(prefix: string): Promise<TokenCandidate[]> {
    assertSystem('candidatesAcrossWorkspaces');
    const rows = await this.db
      .select({ token: apiTokens, workspaceStatus: workspaces.status })
      .from(apiTokens)
      .innerJoin(workspaces, eq(workspaces.id, apiTokens.workspaceId))
      .where(eq(apiTokens.prefix, prefix));
    return rows.map((r) => ({ ...r.token, workspaceStatus: r.workspaceStatus }));
  }

  async touchAcrossWorkspaces(id: string, at: Date): Promise<void> {
    assertSystem('touchAcrossWorkspaces');
    await this.db.update(apiTokens).set({ lastUsedAt: at }).where(eq(apiTokens.id, id));
  }
}
