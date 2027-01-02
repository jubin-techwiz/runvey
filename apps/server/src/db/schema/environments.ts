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
import { apiSources } from './api-sources.ts';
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
    // Named web apps (shop → https://qa.shop.example) that browser steps reach as {{shop}}.
    webApps: jsonb('web_apps').$type<Array<{ name: string; url: string }>>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('environments_workspace_id').on(t.workspaceId),
    uniqueIndex('environments_workspace_name_ci').on(t.workspaceId, sql`lower(${t.name})`),
  ],
);

// One imported API's settings in one environment: its base URL there, and headers and variables
// that go only to that URL. Values are encrypted like the environment's.
export const environmentApiSettings = pgTable(
  'environment_api_settings',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    environmentId: text('environment_id')
      .notNull()
      .references(() => environments.id, { onDelete: 'cascade' }),
    sourceId: text('source_id')
      .notNull()
      .references(() => apiSources.id, { onDelete: 'cascade' }),
    baseUrl: text('base_url').notNull().default(''),
    variables: jsonb('variables').$type<StoredVariable[]>().notNull().default([]),
    defaultHeaders: jsonb('default_headers').$type<Record<string, string>>().notNull().default({}),
  },
  (t) => [
    uniqueIndex('environment_api_settings_environment_source').on(t.environmentId, t.sourceId),
    index('environment_api_settings_source_id').on(t.sourceId),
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
