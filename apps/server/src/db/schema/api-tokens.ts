import type { ApiTokenScope } from '@runvey/contracts';
import { boolean, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './users.ts';
import { workspaces } from './workspaces.ts';

// Tokens CI uses to start and read runs. Only the SHA-256 of the secret is kept (hex), with its
// first 12 characters to find candidates and to tell tokens apart in the list.
export const apiTokens = pgTable(
  'api_tokens',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    scope: text('scope').$type<ApiTokenScope>().notNull(),
    prefix: text('prefix').notNull(),
    hash: text('hash').notNull(),
    allowProduction: boolean('allow_production').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('api_tokens_workspace_id').on(t.workspaceId),
    index('api_tokens_prefix').on(t.prefix),
  ],
);
