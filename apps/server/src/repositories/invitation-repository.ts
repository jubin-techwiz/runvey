import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { invitations } from '../db/schema/index.ts';

export type InvitationRow = typeof invitations.$inferSelect;
export type NewInvitation = Omit<InvitationRow, 'id' | 'acceptedAt' | 'createdAt'>;

// Single-use invitation links. Rows hold the SHA-256 of the link token, never the token.
export class InvitationRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async insert(values: NewInvitation): Promise<InvitationRow> {
    const rows = await this.db
      .insert(invitations)
      .values({ id: crypto.randomUUID(), ...values })
      .returning();
    const row = rows[0];
    if (!row) throw new Error('insert returned no row');
    return row;
  }

  async findByTokenHash(tokenHash: string): Promise<InvitationRow | undefined> {
    const rows = await this.db
      .select()
      .from(invitations)
      .where(eq(invitations.tokenHash, tokenHash))
      .limit(1);
    return rows[0];
  }

  // Marks it used if it still is unused and unexpired. False when someone else got there first.
  async markAccepted(id: string, at: Date): Promise<boolean> {
    const rows = await this.db
      .update(invitations)
      .set({ acceptedAt: at })
      .where(
        and(eq(invitations.id, id), isNull(invitations.acceptedAt), gt(invitations.expiresAt, at)),
      )
      .returning({ id: invitations.id });
    return rows.length > 0;
  }
}
