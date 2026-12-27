import { and, asc, desc, eq, inArray, lt, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { sessions, users } from '../db/schema/index.ts';
import type { UserRow } from './user-repository.ts';

export type SessionRow = typeof sessions.$inferSelect;

// Signed-in browsers. Rows are keyed by the SHA-256 of the cookie token, never the token.
export class SessionRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async insert(values: {
    id: string;
    userId: string;
    ip: string | null;
    userAgent: string | null;
    at: Date;
  }) {
    await this.db.insert(sessions).values({
      id: values.id,
      userId: values.userId,
      ip: values.ip,
      userAgent: values.userAgent,
      createdAt: values.at,
      lastSeenAt: values.at,
    });
  }

  async findWithUser(id: string): Promise<{ session: SessionRow; user: UserRow } | undefined> {
    const rows = await this.db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(sessions.id, id))
      .limit(1);
    return rows[0];
  }

  async touch(id: string, at: Date): Promise<void> {
    await this.db.update(sessions).set({ lastSeenAt: at }).where(eq(sessions.id, id));
  }

  async delete(id: string): Promise<boolean> {
    const rows = await this.db
      .delete(sessions)
      .where(eq(sessions.id, id))
      .returning({ id: sessions.id });
    return rows.length > 0;
  }

  // The public id shown to a person is the first 16 hex characters of the stored key.
  async deleteByPublicId(userId: string, publicId: string): Promise<string | undefined> {
    const rows = await this.db
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), sql`left(${sessions.id}, 16) = ${publicId}`))
      .returning({ id: sessions.id });
    return rows[0]?.id;
  }

  async deleteForUser(userId: string, exceptId?: string): Promise<number> {
    const where = exceptId
      ? and(eq(sessions.userId, userId), ne(sessions.id, exceptId))
      : eq(sessions.userId, userId);
    const rows = await this.db.delete(sessions).where(where).returning({ id: sessions.id });
    return rows.length;
  }

  async listForUser(userId: string): Promise<SessionRow[]> {
    return this.db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, userId))
      .orderBy(desc(sessions.lastSeenAt));
  }

  // Keeps the user's `keep` most recently used sessions and deletes the rest.
  async trimForUser(userId: string, keep: number): Promise<void> {
    const rows = await this.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, userId))
      .orderBy(asc(sessions.lastSeenAt), asc(sessions.createdAt));
    const excess = rows.slice(0, Math.max(0, rows.length - keep)).map((r) => r.id);
    if (excess.length) await this.db.delete(sessions).where(inArray(sessions.id, excess));
  }

  async deleteExpired(idleBefore: Date, createdBefore: Date): Promise<number> {
    const rows = await this.db
      .delete(sessions)
      .where(or(lt(sessions.lastSeenAt, idleBefore), lt(sessions.createdAt, createdBefore)))
      .returning({ id: sessions.id });
    return rows.length;
  }
}
