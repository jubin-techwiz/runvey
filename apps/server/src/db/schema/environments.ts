import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { users } from './users.ts';
import { workspaces } from './workspaces.ts';

type StoredVariable = { name: string; value: string; secret: boolean };

// Where requests go and with which values: one row per environment (Local, Staging, Production…).
// Every variable and header value is stored encrypted (repositories/secret-codec.ts).
export const environments = pgTable(
  'environments',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    baseUrl: text('base_url').notNull().default(''),
    variables: jsonb('variables').$type<StoredVariable[]>().notNull().default([]),
    defaultHeaders: jsonb('default_headers').$type<Record<string, string>>().notNull().default({}),
    requestTimeoutMs: integer('request_timeout_ms'),
    allowInsecureTls: boolean('allow_insecure_tls').notNull().default(false),
    // Extra hosts this environment's credentials may be sent to, besides its base URL.
    trustedHosts: text('trusted_hosts').array().notNull().default([]),
    // Production: runs here ask for confirmation.
    protected: boolean('protected').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('environments_workspace_id').on(t.workspaceId),
    uniqueIndex('environments_workspace_name_ci').on(t.workspaceId, sql`lower(${t.name})`),
  ],
);

// One person's choices within one workspace, such as the environment they work against.
export const userPreferences = pgTable(
  'user_preferences',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Deleting the environment clears the choice.
    selectedEnvironmentId: text('selected_environment_id').references(() => environments.id, {
      onDelete: 'set null',
    }),
    // When they last opened Home: its "Needs attention" lists failures since then.
    homeSeenAt: timestamp('home_seen_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('user_preferences_user_workspace').on(t.userId, t.workspaceId),
    index('user_preferences_workspace_id').on(t.workspaceId),
  ],
);
