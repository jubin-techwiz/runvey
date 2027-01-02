// First: switches V8 to a linear-time regex engine on runaway backtracking, before any regex runs.
import type { RequestFileService } from './services/request-file-service.ts';
import './security/regex-safety.ts';
import { createApp, sessionServiceFor } from './app.ts';
import { SetupCode } from './auth/setup.ts';
import { keyOptionsFrom, loadEnv } from './config/env.ts';
import { createDb } from './db/client.ts';
import { migrateDb } from './db/migrate.ts';
import { recoverInterruptedRuns } from './execution/run-service.ts';
import { recoverInterruptedSchedules, type Scheduler } from './execution/scheduler.ts';
import { createLogger } from './logger.ts';
import { UserRepository } from './repositories/user-repository.ts';
import { initEncryption } from './security/encryption.ts';
import type { AiSettingsService } from './services/ai-settings-service.ts';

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

// Scheduled runs a stopped server left going are noted on their schedules, then every such run
// is marked: none can finish.
await recoverInterruptedSchedules(db.db);
// Runs a stopped server left queued or running can never finish: they read error.
const interrupted = await recoverInterruptedRuns(db.db);
if (interrupted > 0) logger.warn({ interrupted }, 'marked runs interrupted by a restart');

const { keyring, source: keySource } = await initEncryption(db, keyOptionsFrom(env));
if (keySource === 'generated' || keySource === 'data-dir-file') {
  logger.warn(
    `Secrets are encrypted with a key stored in ${env.RUNVEY_DATA_DIR}. Back it up with the database, ` +
      'and set RUNVEY_ENCRYPTION_KEY_FILE to keep the key apart from the data.',
  );
}
logger.info({ keyId: keyring.keyId, keySource }, 'encryption key ready');

// First run: no accounts yet. The code is the proof that whoever creates the owner can read this log.
let setupCode: SetupCode | undefined;
if ((await new UserRepository(db.db).count()) === 0) {
  setupCode = SetupCode.generate();
  logger.warn(
    `Runvey is not set up yet. Open it in a browser and enter this code. Setup code: ${setupCode.value}`,
  );
}

const sessions = sessionServiceFor(env, db);
const sweep = setInterval(() => {
  sessions
    .sweep()
    .catch((err: unknown) => logger.warn({ err }, 'could not delete expired sessions'));
}, 10 * 60_000);
sweep.unref();

const app = createApp(env, {
  db,
  keyring,
  sessions,
  ...(setupCode ? { setupCode } : {}),
});
// Uploaded request files nothing refers to any more, a day after upload.
const fileSweep = setInterval(() => {
  (app.locals.requestFiles as RequestFileService)
    .sweep()
    .catch((err: unknown) => logger.warn({ err }, 'could not delete unused request files'));
}, 60 * 60_000);
fileSweep.unref();
// AI usage rows past 13 months, once a day.
const aiUsageSweep = setInterval(
  () => {
    (app.locals.aiSettings as AiSettingsService)
      .pruneUsage()
      .catch((err: unknown) => logger.warn({ err }, 'could not delete old AI usage'));
  },
  24 * 60 * 60_000,
);
aiUsageSweep.unref();
const scheduler = app.locals.scheduler as Scheduler;
if (env.RUNVEY_SCHEDULER === 'on') {
  await scheduler.start();
  logger.info({ tickSeconds: env.RUNVEY_SCHEDULER_TICK_SECONDS }, 'scheduler started');
} else {
  logger.warn('The scheduler is off (RUNVEY_SCHEDULER=off): schedules only run with Run now.');
}
const server = app.listen(env.PORT, () => {
  logger.info(`Runvey listening on :${env.PORT}`);
});
(app.locals.attachLiveSockets as (s: typeof server) => void)(server);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    logger.info({ signal }, 'shutting down');
    // No new scheduled runs while the queue drains.
    scheduler.stop();
    server.close(() => {
      const browsers = app.locals.browserPool as { close(): Promise<void> } | undefined;
      const recorder = app.locals.recorder as { close(): Promise<void> } | undefined;
      const alerts = app.locals.alerts as { idle(): Promise<void> };
      // Alerts on their way get a few seconds to arrive before the database closes.
      const alertsSent = Promise.race([
        alerts.idle(),
        new Promise((resolve) => setTimeout(resolve, 5000).unref()),
      ]);
      Promise.resolve(alertsSent)
        .then(() => recorder?.close())
        .catch(() => {})
        .then(() => browsers?.close())
        .catch(() => {})
        .finally(() => db.close().finally(() => process.exit(0)));
    });
  });
}
