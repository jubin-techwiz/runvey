import { HomeQuery, type OkResponse } from '@runvey/contracts';
import { Router } from 'express';
import { requireSignedIn } from '../auth/middleware.ts';
import type { Db } from '../db/client.ts';
import { parseBody } from '../middleware/validate.ts';
import { HomeService } from '../services/home-service.ts';

// Home for the request's workspace and the signed-in person.
export function homeRouter(deps: { db: Db }): Router {
  const service = new HomeService(deps.db);
  const router = Router();

  router.get('/home', async (req, res) => {
    const { tz } = parseBody(HomeQuery, req.query);
    res.json(await service.summary(requireSignedIn(res).user.id, tz));
  });
  router.post('/home/seen', async (_req, res) => {
    await service.markSeen(requireSignedIn(res).user.id);
    const body: OkResponse = { ok: true };
    res.json(body);
  });

  return router;
}
