import type { HealthResponse } from '@runvey/contracts';
import { Router } from 'express';

export function healthRouter(opts: { version: string; startedAt: number }): Router {
  const router = Router();
  router.get('/health', (_req, res) => {
    const body: HealthResponse = {
      status: 'ok',
      version: opts.version,
      uptimeSeconds: Math.max(0, Math.round((Date.now() - opts.startedAt) / 1000)),
    };
    res.json(body);
  });
  return router;
}
