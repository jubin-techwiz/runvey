import { desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { apiSources } from '../db/schema/index.ts';
import type { SecretCodec } from './secret-codec.ts';
import { WorkspaceRepository } from './workspace-repository.ts';

export type SourceRow = typeof apiSources.$inferSelect;
export type SourceValues = Omit<SourceRow, 'id' | 'workspaceId' | 'createdAt' | 'updatedAt'>;

const aad = (id: string) => ({
  variables: `source:${id}:variables`,
  headers: `source:${id}:headers`,
});

// Imported sources of the current workspace. Their variable and header values (collection
// variables, a collection's auth) are encrypted like an environment's; callers see plaintext rows
// and mask them before responding.
export class SourceRepository extends WorkspaceRepository<typeof apiSources> {
  private readonly codec: SecretCodec;

  constructor(db: Db, codec: SecretCodec) {
    super(db, apiSources);
    this.codec = codec;
  }

  // The same repository on a transaction.
  on(tx: Db): SourceRepository {
    return new SourceRepository(tx, this.codec);
  }

  private decode(row: SourceRow): SourceRow {
    const keys = aad(row.id);
    return {
      ...row,
      sourceVariables: this.codec.decodeVariables(row.sourceVariables, keys.variables),
      sourceDefaultHeaders: this.codec.decodeMap(row.sourceDefaultHeaders, keys.headers),
    };
  }

  private encode<P extends Partial<SourceValues>>(id: string, values: P): P {
    const keys = aad(id);
    return {
      ...values,
      ...(values.sourceVariables
        ? { sourceVariables: this.codec.encodeVariables(values.sourceVariables, keys.variables) }
        : {}),
      ...(values.sourceDefaultHeaders
        ? { sourceDefaultHeaders: this.codec.encodeMap(values.sourceDefaultHeaders, keys.headers) }
        : {}),
    };
  }

  async listDecrypted(): Promise<SourceRow[]> {
    const rows = await this.db
      .select()
      .from(apiSources)
      .where(this.scope())
      .orderBy(desc(apiSources.importedAt));
    return rows.map((r) => this.decode(r));
  }

  async findDecrypted(id: string): Promise<SourceRow | undefined> {
    const row = await this.findById(id);
    return row ? this.decode(row) : undefined;
  }

  async findByUrl(url: string): Promise<SourceRow | undefined> {
    const rows = await this.db
      .select()
      .from(apiSources)
      .where(this.scope(eq(apiSources.origin, 'url'), eq(apiSources.location, url)))
      .limit(1);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }

  async create(values: SourceValues): Promise<SourceRow> {
    const id = crypto.randomUUID();
    return this.decode(await this.insert({ id, ...this.encode(id, values) }));
  }

  async change(id: string, patch: Partial<SourceValues>): Promise<SourceRow | undefined> {
    const row = await this.update(id, this.encode(id, { ...patch, updatedAt: new Date() }));
    return row ? this.decode(row) : undefined;
  }
}
