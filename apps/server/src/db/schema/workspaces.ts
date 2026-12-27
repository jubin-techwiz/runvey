import { sql } from 'drizzle-orm';
import { index, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './users.ts';

// Where work lives. Everyone has one personal workspace; teams share team workspaces.
// Instance-level: these rows decide access, so they are read before any workspace context exists.
export const workspaces = pgTable(
  'workspaces',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    // personal | team
    kind: text('kind').notNull(),
    // The person a personal workspace belongs to; the creator of a team workspace.
    ownerUserId: text('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    description: text('description'),
    // active | archived
    status: text('status').notNull().default('active'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('workspaces_owner_user_id').on(t.ownerUserId),
    // One personal workspace per person.
    uniqueIndex('workspaces_one_personal').on(t.ownerUserId).where(sql`${t.kind} = 'personal'`),
    // Open team workspaces have distinct names, ignoring case.
    uniqueIndex('workspaces_team_name_ci')
      .on(sql`lower(${t.name})`)
      .where(sql`${t.kind} = 'team' and ${t.status} = 'active'`),
  ],
);
