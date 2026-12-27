import { asc, count, eq, ilike, inArray, or, type SQL, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { apiDefinitions } from '../db/schema/index.ts';
import { WorkspaceRepository } from './workspace-repository.ts';

export type DefinitionRow = typeof apiDefinitions.$inferSelect;
export type DefinitionValues = Omit<
  DefinitionRow,
  'id' | 'workspaceId' | 'sourceId' | 'edited' | 'createdAt' | 'updatedAt'
>;

export type DefinitionFilter = {
  q?: string | undefined;
  tag?: string | undefined;
  sourceId?: string | undefined;
  method?: string | undefined;
};

// LIKE treats % and _ as wildcards; search for them literally.
const likeText = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

function conditionsFor(f: DefinitionFilter): (SQL | undefined)[] {
  return [
    f.q
      ? or(
          ilike(apiDefinitions.path, likeText(f.q)),
          ilike(apiDefinitions.summary, likeText(f.q)),
          ilike(apiDefinitions.operationId, likeText(f.q)),
        )
      : undefined,
    f.tag ? sql`${f.tag} = any(${apiDefinitions.tags})` : undefined,
    f.sourceId ? eq(apiDefinitions.sourceId, f.sourceId) : undefined,
    f.method ? eq(apiDefinitions.method, f.method as DefinitionRow['method']) : undefined,
  ];
}

// Rows per INSERT: keeps each statement well under Postgres' 65,535 bind parameters.
const CHUNK = 500;

// Endpoints of the current workspace's sources.
export class DefinitionRepository extends WorkspaceRepository<typeof apiDefinitions> {
  constructor(db: Db) {
    super(db, apiDefinitions);
  }

  // The same repository on a transaction.
  on(tx: Db): DefinitionRepository {
    return new DefinitionRepository(tx);
  }

  async insertMany(sourceId: string, values: readonly DefinitionValues[]): Promise<number> {
    const workspaceId = this.workspaceId();
    for (let i = 0; i < values.length; i += CHUNK) {
      const rows = values
        .slice(i, i + CHUNK)
        .map((v) => ({ ...v, id: crypto.randomUUID(), workspaceId, sourceId }));
      await this.db.insert(apiDefinitions).values(rows);
    }
    return values.length;
  }

  // In creation order, which is how re-import pairs repeated fingerprints.
  async listBySource(sourceId: string): Promise<DefinitionRow[]> {
    return this.db
      .select()
      .from(apiDefinitions)
      .where(this.scope(eq(apiDefinitions.sourceId, sourceId)))
      .orderBy(asc(apiDefinitions.createdAt), asc(apiDefinitions.id));
  }

  async search(filter: DefinitionFilter, page: { limit: number; offset: number }) {
    const where = this.scope(...conditionsFor(filter));
    const [rows, [total]] = await Promise.all([
      this.db
        .select({
          id: apiDefinitions.id,
          sourceId: apiDefinitions.sourceId,
          tag: apiDefinitions.tag,
          method: apiDefinitions.method,
          path: apiDefinitions.path,
          operationId: apiDefinitions.operationId,
          summary: apiDefinitions.summary,
          edited: apiDefinitions.edited,
        })
        .from(apiDefinitions)
        .where(where)
        .orderBy(
          asc(sql`lower(${apiDefinitions.tag})`),
          asc(apiDefinitions.path),
          asc(apiDefinitions.method),
          asc(apiDefinitions.id),
        )
        .limit(page.limit)
        .offset(page.offset),
      this.db.select({ n: count() }).from(apiDefinitions).where(where),
    ]);
    return { rows, total: total?.n ?? 0 };
  }

  // Every tag with the number of endpoints that carry it.
  async tagCounts(sourceId?: string): Promise<Array<{ name: string; count: number }>> {
    const where = this.scope(sourceId ? eq(apiDefinitions.sourceId, sourceId) : undefined);
    const tag = sql<string>`unnest(${apiDefinitions.tags})`;
    const rows = await this.db
      .select({ name: tag, count: count() })
      .from(apiDefinitions)
      .where(where)
      .groupBy(sql`1`);
    return rows
      .map((r) => ({ name: r.name, count: Number(r.count) }))
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  }

  async change(id: string, patch: Partial<DefinitionValues> & { edited?: boolean }) {
    const values = { ...patch, updatedAt: new Date() };
    return this.update(id, values);
  }

  async deleteMany(ids: readonly string[]): Promise<void> {
    for (let i = 0; i < ids.length; i += CHUNK) {
      await this.db
        .delete(apiDefinitions)
        .where(this.scope(inArray(apiDefinitions.id, ids.slice(i, i + CHUNK))));
    }
  }

  async countBySource(sourceId: string): Promise<number> {
    const [row] = await this.db
      .select({ n: count() })
      .from(apiDefinitions)
      .where(this.scope(eq(apiDefinitions.sourceId, sourceId)));
    return row?.n ?? 0;
  }
}
