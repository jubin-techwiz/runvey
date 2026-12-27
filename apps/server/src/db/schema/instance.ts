import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// Instance-wide facts that are not tied to a workspace, such as the encryption key fingerprint.
export const instanceMeta = pgTable('instance_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
