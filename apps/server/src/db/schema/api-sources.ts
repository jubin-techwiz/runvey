import type { DetectedAuth, SourceOrigin, SourceType } from '@runvey/contracts';
import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { workspaces } from './workspaces.ts';

type StoredVariable = { name: string; value: string; secret: boolean };

// One imported definition (an OpenAPI document or a Postman collection) and what it said about
// where and how to call it. Variable and header values are stored encrypted.
export const apiSources = pgTable(
  'api_sources',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type').$type<SourceType>().notNull(),
    origin: text('origin').$type<SourceOrigin>().notNull(),
    // The URL it came from, or the uploaded file's name; null when pasted.
    location: text('location'),
    specVersion: text('spec_version').notNull(),
    apiCount: integer('api_count').notNull().default(0),
    // sha256 of the definition text, so a re-import can say "nothing changed".
    rawHash: text('raw_hash').notNull(),
    // The base URL people chose for it, which wins over the detected one.
    serviceBaseUrl: text('service_base_url'),
    detectedBaseUrl: text('detected_base_url'),
    detectedAuth: jsonb('detected_auth').$type<DetectedAuth[]>().notNull().default([]),
    sourceVariables: jsonb('source_variables').$type<StoredVariable[]>().notNull().default([]),
    sourceDefaultHeaders: jsonb('source_default_headers')
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('api_sources_workspace_id').on(t.workspaceId),
    // One source per URL in a workspace: importing it again is a re-import.
    uniqueIndex('api_sources_workspace_url')
      .on(t.workspaceId, t.location)
      .where(sql`${t.origin} = 'url'`),
  ],
);
