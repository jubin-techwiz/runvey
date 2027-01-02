import type { AlertChannelType, WebhookFormat } from '@runvey/contracts';
import { boolean, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './users.ts';
import { workspaces } from './workspaces.ts';

// Where a schedule's alerts go: a webhook (Slack, Teams or Runvey's own JSON) or email addresses.
// url is encrypted, bound to "alert-channel:<id>:url"; host is kept beside it so the API can show
// where it points without decrypting it.
export const alertChannels = pgTable(
  'alert_channels',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type').$type<AlertChannelType>().notNull(),
    format: text('format').$type<WebhookFormat>(),
    url: text('url'),
    host: text('host'),
    recipients: text('recipients').array().notNull().default([]),
    enabled: boolean('enabled').notNull().default(true),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('alert_channels_workspace_id').on(t.workspaceId)],
);
