import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { userPreferences } from '../db/schema/index.ts';
import { WorkspaceRepository } from './workspace-repository.ts';

// One person's choices in the current workspace.
export class PreferenceRepository extends WorkspaceRepository<typeof userPreferences> {
  constructor(db: Db) {
    super(db, userPreferences);
  }

  async selectedEnvironment(userId: string): Promise<string | null> {
    const rows = await this.db
      .select({ id: userPreferences.selectedEnvironmentId })
      .from(userPreferences)
      .where(this.scope(eq(userPreferences.userId, userId)))
      .limit(1);
    return rows[0]?.id ?? null;
  }

  async selectEnvironment(userId: string, environmentId: string | null): Promise<void> {
    const workspaceId = this.workspaceId();
    await this.db
      .insert(userPreferences)
      .values({
        id: crypto.randomUUID(),
        workspaceId,
        userId,
        selectedEnvironmentId: environmentId,
      })
      .onConflictDoUpdate({
        target: [userPreferences.userId, userPreferences.workspaceId],
        // The conflict target is (user, workspace): only the current workspace's row can change.
        set: { selectedEnvironmentId: environmentId, updatedAt: new Date() },
      });
  }

  async homeSeenAt(userId: string): Promise<Date | null> {
    const rows = await this.db
      .select({ at: userPreferences.homeSeenAt })
      .from(userPreferences)
      .where(this.scope(eq(userPreferences.userId, userId)))
      .limit(1);
    return rows[0]?.at ?? null;
  }

  async markHomeSeen(userId: string): Promise<void> {
    const now = new Date();
    await this.db
      .insert(userPreferences)
      .values({ id: crypto.randomUUID(), workspaceId: this.workspaceId(), userId, homeSeenAt: now })
      .onConflictDoUpdate({
        target: [userPreferences.userId, userPreferences.workspaceId],
        set: { homeSeenAt: now, updatedAt: now },
      });
  }
}
