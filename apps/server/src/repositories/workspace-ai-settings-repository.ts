import type { WorkspaceAiSettings } from '@runvey/contracts';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { workspaceAiSettings } from '../db/schema/index.ts';

const DEFAULTS: WorkspaceAiSettings = { enabled: true, monthlyTokenCap: null };

// A workspace's AI switch and cap. No row means AI is on with no cap.
export class WorkspaceAiSettingsRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async get(workspaceId: string): Promise<WorkspaceAiSettings> {
    const [row] = await this.db
      .select()
      .from(workspaceAiSettings)
      .where(eq(workspaceAiSettings.workspaceId, workspaceId));
    return row ? { enabled: row.enabled, monthlyTokenCap: row.monthlyTokenCap } : { ...DEFAULTS };
  }

  async upsert(
    workspaceId: string,
    patch: Partial<WorkspaceAiSettings>,
  ): Promise<WorkspaceAiSettings> {
    const next = { ...(await this.get(workspaceId)), ...patch };
    await this.db
      .insert(workspaceAiSettings)
      .values({ workspaceId, ...next })
      .onConflictDoUpdate({
        target: workspaceAiSettings.workspaceId,
        set: { ...next, updatedAt: new Date() },
      });
    return next;
  }
}
