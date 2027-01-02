import type { AiAdapter, AiPreset } from '@runvey/contracts';
import { asc, eq, ne } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { aiProviders } from '../db/schema/index.ts';
import type { SecretCodec } from './secret-codec.ts';

export type AiProviderRow = typeof aiProviders.$inferSelect;

// A provider as the AI code uses it: the key in plaintext, never returned by the API.
export type DecryptedAiProvider = {
  id: string;
  preset: AiPreset;
  adapter: AiAdapter;
  label: string;
  baseUrl: string;
  apiKey: string | null;
  model: string;
  enabled: boolean;
  isDefault: boolean;
};

// A provider as the API shows it: whether a key is stored, not the key.
export type AiProviderSummary = Omit<DecryptedAiProvider, 'apiKey'> & {
  hasKey: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type NewAiProvider = Omit<DecryptedAiProvider, 'id'>;
export type AiProviderPatch = Partial<Omit<DecryptedAiProvider, 'id' | 'preset' | 'adapter'>>;

const keyAad = (id: string) => `ai-provider:${id}:api-key`;

// Instance-level AI providers. The key is encrypted at rest with the instance keyring.
export class AiProviderRepository {
  private readonly db: Db;
  private readonly codec: SecretCodec;

  constructor(db: Db, codec: SecretCodec) {
    this.db = db;
    this.codec = codec;
  }

  private summary(row: AiProviderRow): AiProviderSummary {
    const { apiKeyEnc, ...rest } = row;
    return { ...rest, hasKey: apiKeyEnc !== null && apiKeyEnc !== '' };
  }

  private decrypt(row: AiProviderRow): DecryptedAiProvider {
    return {
      id: row.id,
      preset: row.preset,
      adapter: row.adapter,
      label: row.label,
      baseUrl: row.baseUrl,
      apiKey: row.apiKeyEnc ? this.codec.decodeString(row.apiKeyEnc, keyAad(row.id)) : null,
      model: row.model,
      enabled: row.enabled,
      isDefault: row.isDefault,
    };
  }

  private encKey(id: string, key: string | null): string | null {
    return key ? this.codec.encodeString(key, keyAad(id)) : null;
  }

  async list(): Promise<AiProviderSummary[]> {
    const rows = await this.db.select().from(aiProviders).orderBy(asc(aiProviders.createdAt));
    return rows.map((r) => this.summary(r));
  }

  async summaryOf(id: string): Promise<AiProviderSummary | undefined> {
    const [row] = await this.db.select().from(aiProviders).where(eq(aiProviders.id, id));
    return row ? this.summary(row) : undefined;
  }

  async get(id: string): Promise<DecryptedAiProvider | undefined> {
    const [row] = await this.db.select().from(aiProviders).where(eq(aiProviders.id, id));
    return row ? this.decrypt(row) : undefined;
  }

  // The default provider, only while it is enabled.
  async getDefault(): Promise<DecryptedAiProvider | undefined> {
    const [row] = await this.db.select().from(aiProviders).where(eq(aiProviders.isDefault, true));
    return row?.enabled ? this.decrypt(row) : undefined;
  }

  async create(values: NewAiProvider): Promise<AiProviderSummary> {
    const id = crypto.randomUUID();
    const { apiKey, isDefault, ...rest } = values;
    return this.db.transaction(async (tx) => {
      if (isDefault) await tx.update(aiProviders).set({ isDefault: false });
      const [row] = await tx
        .insert(aiProviders)
        .values({ id, ...rest, isDefault, apiKeyEnc: this.encKey(id, apiKey) })
        .returning();
      if (!row) throw new Error('insert returned no row');
      return this.summary(row);
    });
  }

  async update(id: string, patch: AiProviderPatch): Promise<AiProviderSummary | undefined> {
    const { apiKey, isDefault, ...rest } = patch;
    return this.db.transaction(async (tx) => {
      if (isDefault) {
        await tx.update(aiProviders).set({ isDefault: false }).where(ne(aiProviders.id, id));
      }
      const [row] = await tx
        .update(aiProviders)
        .set({
          ...rest,
          ...(isDefault !== undefined ? { isDefault } : {}),
          ...(apiKey !== undefined ? { apiKeyEnc: this.encKey(id, apiKey) } : {}),
          updatedAt: new Date(),
        })
        .where(eq(aiProviders.id, id))
        .returning();
      return row ? this.summary(row) : undefined;
    });
  }

  async setDefault(id: string): Promise<AiProviderSummary | undefined> {
    return this.update(id, { isDefault: true });
  }

  async delete(id: string): Promise<boolean> {
    const rows = await this.db.delete(aiProviders).where(eq(aiProviders.id, id)).returning();
    return rows.length > 0;
  }
}
