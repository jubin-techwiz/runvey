import { CreateApiTokenRequest, type OkResponse } from '@runvey/contracts';
import { type Request, Router } from 'express';
import { ApiTokenService } from '../auth/api-tokens.ts';
import type { AuditSink } from '../auth/audit.ts';
import type { Db } from '../db/client.ts';
import { parseBody } from '../middleware/validate.ts';

const idOf = (req: Request) => (typeof req.params.id === 'string' ? req.params.id : '');

// The workspace's API tokens. Creating and revoking one is a workspace-admin act (Ruling R4).
export function apiTokensRouter(deps: { db: Db; audit: AuditSink; now?: () => Date }): Router {
  const service = new ApiTokenService(deps);
  const router = Router();

  router.get('/api-tokens', async (_req, res) => {
    res.json(await service.list());
  });

  router.post('/api-tokens', async (req, res) => {
    res.status(201).json(await service.create(parseBody(CreateApiTokenRequest, req.body)));
  });

  router.delete('/api-tokens/:id', async (req, res) => {
    await service.revoke(idOf(req));
    const body: OkResponse = { ok: true };
    res.json(body);
  });

  return router;
}
