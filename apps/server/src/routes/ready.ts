import type { ReadyResponse } from '@runvey/contracts';
import { Router } from 'express';
import { type DbHandle, pingDb } from '../db/client.ts';

// Readiness: can this instance serve requests right now? (Liveness is /api/health.)
export function readyRouter(opts: { db: DbHandle }): Router {
  const router = Router();
  router.get('/ready', async (req, res) => {
    try {
      await pingDb(opts.db);
      const body: ReadyResponse = { status: 'ready' };
      res.json(body);
    } catch (err) {
      req.log?.warn({ err }, 'readiness check failed: database');
      const body: ReadyResponse = { status: 'not-ready', checks: { database: 'down' } };
      res.status(503).json(body);
    }
  });
  return router;
}
