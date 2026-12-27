import { count, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { users } from '../db/schema/index.ts';

export type UserRow = typeof users.$inferSelect;
export type NewUser = Pick<
  UserRow,
  'username' | 'displayName' | 'passwordHash' | 'instanceRole'
> & {
  email?: string | null;
};

// People who can sign in. Instance-level, not workspace data, so not a WorkspaceRepository.
export class UserRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async count(): Promise<number> {
    const rows = await this.db.select({ n: count() }).from(users);
    return rows[0]?.n ?? 0;
  }

  async findById(id: string): Promise<UserRow | undefined> {
    const rows = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0];
  }

  // By username, or by email when no username matches. Case-insensitive.
  async findByLogin(login: string): Promise<UserRow | undefined> {
    const value = login.trim().toLowerCase();
    const byName = await this.db
      .select()
      .from(users)
      .where(sql`lower(${users.username}) = ${value}`)
      .limit(1);
    if (byName[0]) return byName[0];
    const byEmail = await this.db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${value}`)
      .limit(1);
    return byEmail[0];
  }

  async insert(values: NewUser): Promise<UserRow> {
    const rows = await this.db
      .insert(users)
      .values({ id: crypto.randomUUID(), ...values })
      .returning();
    const row = rows[0];
    if (!row) throw new Error('insert returned no row');
    return row;
  }

  async list(): Promise<UserRow[]> {
    return this.db.select().from(users).orderBy(users.createdAt);
  }

  async setPasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.db
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, id));
  }

  async setStatus(id: string, status: 'active' | 'disabled'): Promise<void> {
    await this.db.update(users).set({ status, updatedAt: new Date() }).where(eq(users.id, id));
  }

  async recordLogin(id: string, at: Date): Promise<void> {
    await this.db.update(users).set({ lastLoginAt: at }).where(eq(users.id, id));
  }
}

// Postgres unique_violation, as raised by node-postgres and PGlite, possibly wrapped by Drizzle.
export function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 3; depth++) {
    if (typeof e === 'object' && 'code' in e && e.code === '23505') return true;
    e = typeof e === 'object' && 'cause' in e ? e.cause : undefined;
  }
  return false;
}
