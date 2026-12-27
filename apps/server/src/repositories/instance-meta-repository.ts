import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { instanceMeta } from '../db/schema/index.ts';

// Instance-wide facts (not workspace data): one value per key.
export class InstanceMetaRepository {
  constructor(private readonly db: Db) {}

  async get(key: string): Promise<string | undefined> {
    const rows = await this.db
      .select()
      .from(instanceMeta)
      .where(eq(instanceMeta.key, key))
      .limit(1);
    return rows[0]?.value;
  }

  async set(key: string, value: string): Promise<void> {
    await this.db
      .insert(instanceMeta)
      .values({ key, value })
      .onConflictDoUpdate({ target: instanceMeta.key, set: { value, updatedAt: new Date() } });
  }
}
