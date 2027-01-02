import type { AiFeature } from '@runvey/contracts';
import { and, count, eq, gte, lt, sum } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { aiUsage } from '../db/schema/index.ts';

export type AiUsageValues = Omit<typeof aiUsage.$inferInsert, 'id'>;
type Totals = { calls: number; inputTokens: number; outputTokens: number };
export type AiMonthTotals = { byFeature: (Totals & { feature: AiFeature })[]; total: Totals };

const nextMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));

// One row per AI call: what caps count and the usage view shows.
export class AiUsageRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async record(values: AiUsageValues): Promise<void> {
    await this.db.insert(aiUsage).values({ id: crypto.randomUUID(), ...values });
  }

  // Totals for the calendar month (UTC) that starts at monthStart.
  async monthTotals(workspaceId: string, monthStart: Date): Promise<AiMonthTotals> {
    const rows = await this.db
      .select({
        feature: aiUsage.feature,
        calls: count(),
        inputTokens: sum(aiUsage.inputTokens),
        outputTokens: sum(aiUsage.outputTokens),
      })
      .from(aiUsage)
      .where(
        and(
          eq(aiUsage.workspaceId, workspaceId),
          gte(aiUsage.createdAt, monthStart),
          lt(aiUsage.createdAt, nextMonth(monthStart)),
        ),
      )
      .groupBy(aiUsage.feature);
    const byFeature = rows
      .map((r) => ({
        feature: r.feature,
        calls: Number(r.calls),
        inputTokens: Number(r.inputTokens ?? 0),
        outputTokens: Number(r.outputTokens ?? 0),
      }))
      .sort((a, b) => a.feature.localeCompare(b.feature));
    const total = byFeature.reduce(
      (t, f) => ({
        calls: t.calls + f.calls,
        inputTokens: t.inputTokens + f.inputTokens,
        outputTokens: t.outputTokens + f.outputTokens,
      }),
      { calls: 0, inputTokens: 0, outputTokens: 0 },
    );
    return { byFeature, total };
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const rows = await this.db
      .delete(aiUsage)
      .where(lt(aiUsage.createdAt, cutoff))
      .returning({ id: aiUsage.id });
    return rows.length;
  }
}
