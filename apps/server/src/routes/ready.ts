import type { ReadyResponse } from '@runvey/contracts';
import { Router } from 'express';
import type { BrowserPool } from '../browser/browser-pool.ts';
import { type DbHandle, pingDb } from '../db/client.ts';

// Readiness: can this instance serve requests right now? (Liveness is /api/health.) Chromium is
// reported but never makes the instance not ready, and checking never starts it.
export function readyRouter(opts: { db: DbHandle; browsers: BrowserPool }): Router {
  const router = Router();
  router.get('/ready', async (req, res) => {
    const browser = await opts.browsers.refresh();
    try {
      await pingDb(opts.db);
      const body: ReadyResponse = { status: 'ready', checks: { database: 'up', browser } };
      res.json(body);
    } catch (err) {
      req.log?.warn({ err }, 'readiness check failed: database');
      const body: ReadyResponse = { status: 'not-ready', checks: { database: 'down', browser } };
      res.status(503).json(body);
    }
  });
  return router;
}
