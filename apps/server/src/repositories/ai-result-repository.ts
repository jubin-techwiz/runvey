import type { AiFeature } from '@runvey/contracts';
import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { aiResults } from '../db/schema/index.ts';

export type AiResultRow = typeof aiResults.$inferSelect;
export type AiResultValues = Omit<typeof aiResults.$inferInsert, 'id' | 'createdAt'>;

// Validated proposals, reused while the redacted input (input_hash) is unchanged.
export class AiResultRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async find(
    workspaceId: string,
    feature: AiFeature,
    subjectKind: string,
    subjectId: string,
    inputHash: string,
  ): Promise<AiResultRow | undefined> {
    const [row] = await this.db
      .select()
      .from(aiResults)
      .where(
        and(
          eq(aiResults.workspaceId, workspaceId),
          eq(aiResults.feature, feature),
          eq(aiResults.subjectKind, subjectKind),
          eq(aiResults.subjectId, subjectId),
          eq(aiResults.inputHash, inputHash),
        ),
      )
      .orderBy(desc(aiResults.createdAt))
      .limit(1);
    return row;
  }

  async save(values: AiResultValues): Promise<AiResultRow> {
    const [row] = await this.db
      .insert(aiResults)
      .values({ id: crypto.randomUUID(), ...values })
      .returning();
    if (!row) throw new Error('insert returned no row');
    return row;
  }

  async deleteForSubject(subjectKind: string, subjectId: string): Promise<void> {
    await this.db
      .delete(aiResults)
      .where(and(eq(aiResults.subjectKind, subjectKind), eq(aiResults.subjectId, subjectId)));
  }
}
