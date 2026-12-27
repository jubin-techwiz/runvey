// First: switches V8 to a linear-time regex engine on runaway backtracking, before any regex runs.
import './security/regex-safety.ts';
import { createApp } from './app.ts';
import { loadEnv } from './config/env.ts';
import { createDb } from './db/client.ts';
import { migrateDb } from './db/migrate.ts';
import { createLogger } from './logger.ts';

const env = loadEnv(process.env);
const logger = createLogger(env);

const db = await createDb(env.DATABASE_URL, {
  onPoolError: (err) => logger.error({ err }, 'database connection error'),
});
if (db.kind === 'pglite') {
  logger.warn('Using the embedded database (pglite:). Use Postgres for real data.');
}
await migrateDb(db);
logger.info('database migrations applied');

const server = createApp(env, { db }).listen(env.PORT, () => {
  logger.info(`Runvey listening on :${env.PORT}`);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    logger.info({ signal }, 'shutting down');
    server.close(() => {
      db.close().finally(() => process.exit(0));
    });
  });
}
