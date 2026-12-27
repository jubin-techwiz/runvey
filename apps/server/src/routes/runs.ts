import { type OkResponse, RunListQuery, StartRunRequest } from '@runvey/contracts';
import { type Request, Router } from 'express';
import { requireSignedIn } from '../auth/middleware.ts';
import type { RunService } from '../execution/run-service.ts';
import { parseBody } from '../middleware/validate.ts';

const idOf = (req: Request) => (typeof req.params.id === 'string' ? req.params.id : '');
const ok: OkResponse = { ok: true };

// Starting, following, cancelling and deleting runs in the request's workspace.
export function runsRouter(deps: { runs: RunService }): Router {
  const s = deps.runs;
  const router = Router();

  router.post('/runs', async (req, res) => {
    const input = parseBody(StartRunRequest, req.body);
    res.status(202).json(await s.start(requireSignedIn(res).user.id, input, String(req.id)));
  });
  router.get('/runs', async (req, res) => {
    res.json(await s.list(parseBody(RunListQuery, req.query)));
  });
  router.get('/runs/:id', async (req, res) => {
    res.json(await s.get(idOf(req)));
  });
  router.post('/runs/:id/cancel', async (req, res) => {
    await s.cancel(idOf(req));
    res.json(ok);
  });
  router.delete('/runs/:id', async (req, res) => {
    await s.delete(idOf(req));
    res.json(ok);
  });

  return router;
}
