import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { loadEnv } from '../src/config/env.ts';
import { createDb, type DbHandle, selectRows } from '../src/db/client.ts';
import { createTestDb } from './support/db.ts';
import { testEnv } from './support/env.ts';
import { testKeyring } from './support/keyring.ts';

describe('database', () => {
  let handle: DbHandle;
  beforeAll(async () => {
    handle = await createTestDb();
  });
  afterAll(async () => {
    await handle.close();
  });

  it('migrations apply on a fresh database', async () => {
    const rows = await selectRows<{ n: number }>(
      handle,
      sql`select count(*)::int as n from drizzle.__drizzle_migrations`,
    );
    expect(rows[0]?.n).toBeGreaterThanOrEqual(1);
  });

  it('ready is 200 with a database', async () => {
    const res = await request(createApp(testEnv, { db: handle, keyring: testKeyring })).get(
      '/api/ready',
    );
    expect(res.status).toBe(200);
    // The browser is reported but never fails readiness, and the check doesn't start it.
    expect(res.body).toEqual({
      status: 'ready',
      checks: {
        database: 'up',
        browser: expect.stringMatching(/^(ready|not-installed|unavailable)$/),
      },
    });
  });
});

describe('readiness without a database', () => {
  it('ready is 503 when the database is down', async () => {
    const down = await createTestDb();
    await down.close();
    const res = await request(createApp(testEnv, { db: down, keyring: testKeyring })).get(
      '/api/ready',
    );
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: 'not-ready',
      checks: { database: 'down', browser: expect.any(String) },
    });
  });
});

describe('environment', () => {
  it('env requires DATABASE_URL', () => {
    expect(() => loadEnv({})).toThrow(/Invalid environment: DATABASE_URL/);
  });

  it('env rejects an unknown database scheme', () => {
    expect(() => loadEnv({ DATABASE_URL: 'mysql://x' })).toThrow(/DATABASE_URL/);
  });
});

describe('pglite on disk', () => {
  it('creates missing parent directories', async () => {
    const { mkdtempSync, rmSync, existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const root = mkdtempSync(join(tmpdir(), 'runvey-db-'));
    const target = join(root, 'data', 'db');
    try {
      const handle = await createDb(`pglite:${target}`);
      await handle.close();
      expect(existsSync(target)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
