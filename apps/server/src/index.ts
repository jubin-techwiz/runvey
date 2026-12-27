// First: switches V8 to a linear-time regex engine on runaway backtracking, before any regex runs.
import './security/regex-safety.ts';
import { createApp } from './app.ts';
import { keyOptionsFrom, loadEnv } from './config/env.ts';
import { createDb } from './db/client.ts';
import { migrateDb } from './db/migrate.ts';
import { createLogger } from './logger.ts';
import { initEncryption } from './security/encryption.ts';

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

const { keyring, source: keySource } = await initEncryption(db, keyOptionsFrom(env));
if (keySource === 'generated' || keySource === 'data-dir-file') {
  logger.warn(
    `Secrets are encrypted with a key stored in ${env.RUNVEY_DATA_DIR}. Back it up with the database, ` +
      'and set RUNVEY_ENCRYPTION_KEY_FILE to keep the key apart from the data.',
  );
}
logger.info({ keyId: keyring.keyId, keySource }, 'encryption key ready');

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
