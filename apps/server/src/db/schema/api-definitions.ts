import type { ApiParameter, ApiRequestBody, ApiResponse, HttpMethod } from '@runvey/contracts';
import { boolean, index, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { apiSources } from './api-sources.ts';
import { workspaces } from './workspaces.ts';

// One endpoint of an imported source. edited marks endpoints someone changed in Runvey, so a
// re-import can keep their changes.
export const apiDefinitions = pgTable(
  'api_definitions',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    sourceId: text('source_id')
      .notNull()
      .references(() => apiSources.id, { onDelete: 'cascade' }),
    tag: text('tag').notNull(),
    tags: text('tags').array().notNull().default([]),
    method: text('method').$type<HttpMethod>().notNull(),
    path: text('path').notNull(),
    operationId: text('operation_id'),
    summary: text('summary'),
    description: text('description'),
    parameters: jsonb('parameters').$type<ApiParameter[]>().notNull().default([]),
    requestBody: jsonb('request_body').$type<ApiRequestBody | null>(),
    responses: jsonb('responses').$type<ApiResponse[]>().notNull().default([]),
    edited: boolean('edited').notNull().default(false),
    // Identity across re-imports: the operationId, else METHOD:path. Not unique: broken
    // definitions repeat operationIds, and re-import matches them in order.
    specFingerprint: text('spec_fingerprint').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('api_definitions_workspace_id').on(t.workspaceId),
    index('api_definitions_source_fingerprint').on(t.sourceId, t.specFingerprint),
  ],
);
