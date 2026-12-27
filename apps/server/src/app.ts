import { readFileSync } from 'node:fs';
import express, { type Express, Router } from 'express';
import type { DestinationStream } from 'pino';
import { pinoHttp } from 'pino-http';
import type { Env } from './config/env.ts';
import type { DbHandle } from './db/client.ts';
import { createLogger } from './logger.ts';
import { apiNotFound, errorHandler } from './middleware/error-handler.ts';
import { securityHeaders } from './middleware/security-headers.ts';
import { healthRouter } from './routes/health.ts';
import { openApiRouter } from './routes/openapi.ts';
import { readyRouter } from './routes/ready.ts';
import { serveWeb } from './web/serve-web.ts';

export type CreateAppOptions = {
  db: DbHandle;
  version?: string;
  startedAt?: number;
  // Mounts extra routes on the /api router before the API 404 and error handlers.
  extend?: (api: Router) => void;
  // Where logs go; standard output when omitted. Tests pass a collector.
  logDestination?: DestinationStream;
};

function packageVersion(): string {
  const pkg: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  return typeof pkg === 'object' &&
    pkg !== null &&
    'version' in pkg &&
    typeof pkg.version === 'string'
    ? pkg.version
    : '0.0.0';
}

export function createApp(env: Env, opts: CreateAppOptions): Express {
  const version = opts.version ?? packageVersion();
  const startedAt = opts.startedAt ?? Date.now();
  const logger = createLogger(env, opts.logDestination);

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(express.json({ limit: '1mb' }));
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = req.headers['x-request-id'];
        const reqId = typeof id === 'string' && id.length <= 128 ? id : crypto.randomUUID();
        res.setHeader('X-Request-Id', reqId);
        return reqId;
      },
    }),
  );

  const api = Router();
  api.use(healthRouter({ version, startedAt }));
  api.use(readyRouter({ db: opts.db }));
  api.use(openApiRouter({ version }));
  opts.extend?.(api);
  api.use(apiNotFound);
  app.use('/api', api);

  if (env.SERVE_WEB) app.use(serveWeb(env.WEB_DIST_DIR));
  app.use((_req, res) => {
    res.status(404).type('text/plain').send('Not found');
  });
  app.use(errorHandler);
  return app;
}
