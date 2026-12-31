import { asc, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { alertChannels } from '../db/schema/index.ts';
import { type RowPatch, WorkspaceRepository } from './workspace-repository.ts';

export type AlertChannelRow = typeof alertChannels.$inferSelect;
export type AlertChannelValues = Omit<
  typeof alertChannels.$inferInsert,
  'workspaceId' | 'createdAt' | 'updatedAt'
>;

// Alert channels of the current workspace. The url column holds ciphertext; the service encrypts
// and decrypts it.
export class AlertChannelRepository extends WorkspaceRepository<typeof alertChannels> {
  constructor(db: Db) {
    super(db, alertChannels);
  }

  list(): Promise<AlertChannelRow[]> {
    return this.db
      .select()
      .from(alertChannels)
      .where(this.scope())
      .orderBy(asc(sql`lower(${alertChannels.name})`), asc(alertChannels.createdAt));
  }

  findByIds(ids: string[]): Promise<AlertChannelRow[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db
      .select()
      .from(alertChannels)
      .where(this.scope(inArray(alertChannels.id, ids)));
  }

  create(values: AlertChannelValues): Promise<AlertChannelRow> {
    return this.insert(values);
  }

  change(
    id: string,
    patch: Partial<Omit<AlertChannelValues, 'id'>>,
  ): Promise<AlertChannelRow | undefined> {
    return this.update(id, { ...patch, updatedAt: new Date() } as RowPatch<typeof alertChannels>);
  }

  async count(): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(alertChannels)
      .where(this.scope());
    return row?.n ?? 0;
  }
}
