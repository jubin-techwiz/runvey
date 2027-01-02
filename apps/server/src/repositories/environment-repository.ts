import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { environmentApiSettings, environments } from '../db/schema/index.ts';
import type { SecretCodec } from './secret-codec.ts';
import { WorkspaceRepository } from './workspace-repository.ts';

export type EnvironmentRow = typeof environments.$inferSelect;
export type EnvironmentValues = Omit<
  EnvironmentRow,
  'id' | 'workspaceId' | 'createdAt' | 'updatedAt'
>;
type EnvironmentPatch = Partial<EnvironmentValues> & { updatedAt?: Date };

const aad = (id: string) => ({
  variables: `environment:${id}:variables`,
  headers: `environment:${id}:headers`,
});

// Environments of the current workspace. Variable and header values are encrypted on the way in
// and decrypted on the way out; callers only ever see plaintext rows (mask them before responding).
export class EnvironmentRepository extends WorkspaceRepository<typeof environments> {
  private readonly codec: SecretCodec;

  constructor(db: Db, codec: SecretCodec) {
    super(db, environments);
    this.codec = codec;
  }

  on(tx: Db): EnvironmentRepository {
    return new EnvironmentRepository(tx, this.codec);
  }

  private decode(row: EnvironmentRow): EnvironmentRow {
    const keys = aad(row.id);
    return {
      ...row,
      variables: this.codec.decodeVariables(row.variables, keys.variables),
      defaultHeaders: this.codec.decodeMap(row.defaultHeaders, keys.headers),
    };
  }

  private encode<P extends EnvironmentPatch>(id: string, values: P): P {
    const keys = aad(id);
    return {
      ...values,
      ...(values.variables
        ? { variables: this.codec.encodeVariables(values.variables, keys.variables) }
        : {}),
      ...(values.defaultHeaders
        ? { defaultHeaders: this.codec.encodeMap(values.defaultHeaders, keys.headers) }
        : {}),
    };
  }

  async listDecrypted(): Promise<EnvironmentRow[]> {
    const rows = await this.db
      .select()
      .from(environments)
      .where(this.scope())
      .orderBy(asc(sql`lower(${environments.name})`));
    return rows.map((r) => this.decode(r));
  }

  async findDecrypted(id: string): Promise<EnvironmentRow | undefined> {
    const row = await this.findById(id);
    return row ? this.decode(row) : undefined;
  }

  async create(values: EnvironmentValues): Promise<EnvironmentRow> {
    const id = crypto.randomUUID();
    return this.decode(await this.insert({ id, ...this.encode(id, values) }));
  }

  // Undefined when the environment doesn't exist or, given `expectedUpdatedAt`, was changed since.
  async change(
    id: string,
    patch: Partial<EnvironmentValues>,
    expectedUpdatedAt?: Date,
  ): Promise<EnvironmentRow | undefined> {
    const row = await this.update(
      id,
      this.encode(id, { ...patch, updatedAt: new Date() }),
      // The API shows times to the millisecond; Postgres keeps microseconds.
      expectedUpdatedAt
        ? sql`date_trunc('milliseconds', ${environments.updatedAt}) = ${expectedUpdatedAt.toISOString()}::timestamptz`
        : undefined,
    );
    return row ? this.decode(row) : undefined;
  }
}

export type EnvironmentApiRow = typeof environmentApiSettings.$inferSelect;
export type EnvironmentApiValues = Pick<
  EnvironmentApiRow,
  'sourceId' | 'baseUrl' | 'variables' | 'defaultHeaders'
>;

const apiAad = (id: string) => ({
  variables: `environment-api:${id}:variables`,
  headers: `environment-api:${id}:headers`,
});

// Each environment's settings for each imported API. Encrypted like environments; an
// environment's rows are always replaced as a set.
export class EnvironmentApiRepository extends WorkspaceRepository<typeof environmentApiSettings> {
  private readonly codec: SecretCodec;

  constructor(db: Db, codec: SecretCodec) {
    super(db, environmentApiSettings);
    this.codec = codec;
  }

  on(tx: Db): EnvironmentApiRepository {
    return new EnvironmentApiRepository(tx, this.codec);
  }

  private decode(row: EnvironmentApiRow): EnvironmentApiRow {
    const keys = apiAad(row.id);
    return {
      ...row,
      variables: this.codec.decodeVariables(row.variables, keys.variables),
      defaultHeaders: this.codec.decodeMap(row.defaultHeaders, keys.headers),
    };
  }

  async listFor(environmentIds: readonly string[]): Promise<EnvironmentApiRow[]> {
    if (environmentIds.length === 0) return [];
    const rows = await this.db
      .select()
      .from(environmentApiSettings)
      .where(this.scope(inArray(environmentApiSettings.environmentId, [...environmentIds])));
    return rows.map((r) => this.decode(r));
  }

  async replaceFor(environmentId: string, values: readonly EnvironmentApiValues[]): Promise<void> {
    await this.db
      .delete(environmentApiSettings)
      .where(this.scope(eq(environmentApiSettings.environmentId, environmentId)));
    for (const v of values) {
      const id = crypto.randomUUID();
      const keys = apiAad(id);
      await this.db.insert(environmentApiSettings).values({
        id,
        workspaceId: this.workspaceId(),
        environmentId,
        sourceId: v.sourceId,
        baseUrl: v.baseUrl,
        variables: this.codec.encodeVariables(v.variables, keys.variables),
        defaultHeaders: this.codec.encodeMap(v.defaultHeaders, keys.headers),
      });
    }
  }
}
