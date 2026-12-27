import { mkdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { type SQL, sql } from 'drizzle-orm';
import { drizzle as drizzleNodePg } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import pg from 'pg';
import * as schema from './schema/index.ts';

export type Schema = typeof schema;
export type Db = PgDatabase<PgQueryResultHKT, Schema>;
export type DbKind = 'postgres' | 'pglite';

export type DbHandle = {
  db: Db;
  kind: DbKind;
  close(): Promise<void>;
};

export type CreateDbOptions = {
  // Called when an idle pooled connection fails (for example, the database restarted).
  onPoolError?: (err: Error) => void;
};

const PGLITE_PREFIX = 'pglite:';

// DATABASE_URL forms:
//   postgres://user:pass@host:5432/db (or postgresql://): the supported production database.
//   pglite:memory or pglite:<directory>: embedded Postgres for tests and trying Runvey; not for production.
export async function createDb(url: string, opts: CreateDbOptions = {}): Promise<DbHandle> {
  if (url.startsWith(PGLITE_PREFIX)) {
    const target = url.slice(PGLITE_PREFIX.length);
    const inMemory = target === 'memory' || target === '';
    // PGlite creates only the last directory of the path; a fresh checkout has no ./data yet.
    if (!inMemory) mkdirSync(target, { recursive: true, mode: 0o700 });
    const client = inMemory ? new PGlite() : new PGlite(target);
    await client.waitReady;
    const db = drizzlePglite({ client, schema });
    return { db, kind: 'pglite', close: () => client.close() };
  }
  if (/^postgres(ql)?:\/\//.test(url)) {
    const pool = new pg.Pool({
      connectionString: url,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: 'runvey',
    });
    pool.on('error', (err) => opts.onPoolError?.(err));
    const db = drizzleNodePg({ client: pool, schema });
    return { db, kind: 'postgres', close: () => pool.end() };
  }
  throw new Error('DATABASE_URL must start with postgres://, postgresql:// or pglite:');
}

// Resolves when the database answers a trivial query within the timeout.
export async function pingDb(handle: DbHandle, timeoutMs = 2_000): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('database ping timed out')), timeoutMs);
  });
  try {
    await Promise.race([handle.db.execute(sql`select 1`), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Runs raw SQL and returns its rows. Both drivers answer with { rows }, but the shared Db type
// cannot express that, so the cast lives here once.
export async function selectRows<T>(handle: DbHandle, query: SQL): Promise<T[]> {
  return rowsOf<T>(handle.db, query);
}

export async function rowsOf<T>(db: Db, query: SQL): Promise<T[]> {
  const result = (await db.execute(query)) as unknown as { rows: T[] };
  return result.rows;
}
