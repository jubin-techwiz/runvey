import { createApp } from './app.ts';
import { loadEnv } from './config/env.ts';
import { createLogger } from './logger.ts';

const env = loadEnv(process.env);
const logger = createLogger(env);
const server = createApp(env).listen(env.PORT, () => {
  logger.info(`Runvey listening on :${env.PORT}`);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    logger.info({ signal }, 'shutting down');
    server.close(() => process.exit(0));
  });
}
