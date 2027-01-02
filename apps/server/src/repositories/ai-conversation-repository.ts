import { and, asc, desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { type AiMessageUsage, aiConversations, aiMessages } from '../db/schema/index.ts';

export type AiConversationRow = typeof aiConversations.$inferSelect;
export type AiMessageRow = typeof aiMessages.$inferSelect;
export type NewAiConversation = Pick<
  AiConversationRow,
  'workspaceId' | 'userId' | 'subjectKind' | 'subjectId' | 'title'
>;
export type NewAiMessage = {
  role: 'user' | 'assistant';
  content: string;
  partial: boolean;
  usage?: AiMessageUsage;
};

// Chats with the assistant. Every read and delete is scoped to the owner: nobody else sees them.
export class AiConversationRepository {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async list(workspaceId: string, userId: string): Promise<AiConversationRow[]> {
    return this.db
      .select()
      .from(aiConversations)
      .where(and(eq(aiConversations.workspaceId, workspaceId), eq(aiConversations.userId, userId)))
      .orderBy(desc(aiConversations.updatedAt));
  }

  async get(
    id: string,
    userId: string,
  ): Promise<(AiConversationRow & { messages: AiMessageRow[] }) | undefined> {
    const [row] = await this.db
      .select()
      .from(aiConversations)
      .where(and(eq(aiConversations.id, id), eq(aiConversations.userId, userId)));
    if (!row) return undefined;
    const messages = await this.db
      .select()
      .from(aiMessages)
      .where(eq(aiMessages.conversationId, id))
      .orderBy(asc(aiMessages.createdAt));
    return { ...row, messages };
  }

  async create(values: NewAiConversation): Promise<AiConversationRow> {
    const [row] = await this.db
      .insert(aiConversations)
      .values({ id: crypto.randomUUID(), ...values })
      .returning();
    if (!row) throw new Error('insert returned no row');
    return row;
  }

  async appendMessage(conversationId: string, message: NewAiMessage): Promise<AiMessageRow> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(aiMessages)
        .values({ id: crypto.randomUUID(), conversationId, ...message })
        .returning();
      if (!row) throw new Error('insert returned no row');
      await tx
        .update(aiConversations)
        .set({ updatedAt: new Date() })
        .where(eq(aiConversations.id, conversationId));
      return row;
    });
  }

  async delete(id: string, userId: string): Promise<boolean> {
    const rows = await this.db
      .delete(aiConversations)
      .where(and(eq(aiConversations.id, id), eq(aiConversations.userId, userId)))
      .returning({ id: aiConversations.id });
    return rows.length > 0;
  }

  async deleteAll(workspaceId: string, userId: string): Promise<number> {
    const rows = await this.db
      .delete(aiConversations)
      .where(and(eq(aiConversations.workspaceId, workspaceId), eq(aiConversations.userId, userId)))
      .returning({ id: aiConversations.id });
    return rows.length;
  }
}
