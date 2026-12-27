import pg from 'pg';
import { createDb, type DbHandle } from '../../src/db/client.ts';
import { migrateDb } from '../../src/db/migrate.ts';

// A migrated, empty database for one test file or test.
// PGlite in memory by default; a throwaway database on real Postgres when TEST_DATABASE_URL is set (CI).
export async function createTestDb(): Promise<DbHandle> {
  const adminUrl = process.env.TEST_DATABASE_URL;
  if (!adminUrl) {
    const handle = await createDb('pglite:memory');
    await migrateDb(handle);
    return handle;
  }
  const name = `runvey_test_${crypto.randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database "${name}"`);
  await admin.end();
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const handle = await createDb(url.toString());
  await migrateDb(handle);
  return {
    ...handle,
    async close() {
      await handle.close();
      const cleanup = new pg.Client({ connectionString: adminUrl });
      await cleanup.connect();
      await cleanup.query(`drop database if exists "${name}" with (force)`);
      await cleanup.end();
    },
  };
}
