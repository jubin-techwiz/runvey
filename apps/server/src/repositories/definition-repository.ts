import { count, eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { apiDefinitions } from '../db/schema/index.ts';
import { WorkspaceRepository } from './workspace-repository.ts';

export type DefinitionRow = typeof apiDefinitions.$inferSelect;
export type DefinitionValues = Omit<
  DefinitionRow,
  'id' | 'workspaceId' | 'sourceId' | 'edited' | 'createdAt' | 'updatedAt'
>;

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

  async listBySource(sourceId: string): Promise<DefinitionRow[]> {
    return this.db
      .select()
      .from(apiDefinitions)
      .where(this.scope(eq(apiDefinitions.sourceId, sourceId)));
  }

  async countBySource(sourceId: string): Promise<number> {
    const [row] = await this.db
      .select({ n: count() })
      .from(apiDefinitions)
      .where(this.scope(eq(apiDefinitions.sourceId, sourceId)));
    return row?.n ?? 0;
  }
}
