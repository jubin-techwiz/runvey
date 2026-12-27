import { pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './users.ts';
import { workspaces } from './workspaces.ts';

// Single-use links that let someone create an account (and join a workspace).
export const invitations = pgTable(
  'invitations',
  {
    id: text('id').primaryKey(),
    // hex SHA-256 of the link token
    tokenHash: text('token_hash').notNull(),
    email: text('email'),
    // The workspace the new account joins, if any.
    workspaceId: text('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    invitedBy: text('invited_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('invitations_token_hash').on(t.tokenHash)],
);
