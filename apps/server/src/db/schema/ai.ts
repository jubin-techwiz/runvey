import type { AiAdapter, AiFeature, AiPreset } from '@runvey/contracts';
import { boolean, index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './users.ts';
import { workspaces } from './workspaces.ts';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

// AI providers an instance admin connected. Instance-level. api_key_enc is encrypted, bound to
// "ai-provider:<id>:api-key". At most one row is the default (kept so by the repository).
export const aiProviders = pgTable('ai_providers', {
  id: text('id').primaryKey(),
  preset: text('preset').$type<AiPreset>().notNull(),
  adapter: text('adapter').$type<AiAdapter>().notNull(),
  label: text('label').notNull(),
  baseUrl: text('base_url').notNull(),
  apiKeyEnc: text('api_key_enc'),
  model: text('model').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  isDefault: boolean('is_default').notNull().default(false),
  ...timestamps,
});

// A workspace's AI switch and monthly token cap. No row means on, with no cap.
export const workspaceAiSettings = pgTable('workspace_ai_settings', {
  workspaceId: text('workspace_id')
    .primaryKey()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(true),
  monthlyTokenCap: integer('monthly_token_cap'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// One row per AI call. Kept 13 months, independently of runs.
export const aiUsage = pgTable(
  'ai_usage',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    feature: text('feature').$type<AiFeature>().notNull(),
    providerId: text('provider_id').references(() => aiProviders.id, { onDelete: 'set null' }),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cachedInputTokens: integer('cached_input_tokens').notNull().default(0),
    // ok | an AiErrorCode
    status: text('status').notNull(),
    durationMs: integer('duration_ms').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ai_usage_workspace_created').on(t.workspaceId, t.createdAt)],
);

// A validated proposal, reused while its redacted input is unchanged. Deleted with its subject.
export const aiResults = pgTable(
  'ai_results',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    feature: text('feature').$type<AiFeature>().notNull(),
    subjectKind: text('subject_kind').notNull(),
    subjectId: text('subject_id').notNull(),
    inputHash: text('input_hash').notNull(),
    proposal: jsonb('proposal').$type<unknown>().notNull(),
    model: text('model').notNull(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('ai_results_lookup').on(t.workspaceId, t.feature, t.subjectKind, t.subjectId),
    index('ai_results_subject').on(t.subjectKind, t.subjectId),
  ],
);

// A user's chats with the assistant. Private to that user.
export const aiConversations = pgTable(
  'ai_conversations',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    subjectKind: text('subject_kind'),
    subjectId: text('subject_id'),
    title: text('title').notNull(),
    ...timestamps,
  },
  (t) => [index('ai_conversations_owner').on(t.workspaceId, t.userId, t.updatedAt)],
);

export type AiMessageUsage = { inputTokens: number; outputTokens: number };

export const aiMessages = pgTable(
  'ai_messages',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => aiConversations.id, { onDelete: 'cascade' }),
    role: text('role').$type<'user' | 'assistant'>().notNull(),
    content: text('content').notNull(),
    // true when the stream broke before the answer finished.
    partial: boolean('partial').notNull().default(false),
    usage: jsonb('usage').$type<AiMessageUsage>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ai_messages_conversation').on(t.conversationId, t.createdAt)],
);
