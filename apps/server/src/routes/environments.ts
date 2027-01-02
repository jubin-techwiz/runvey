import {
  CreateEnvironmentRequest,
  EnvironmentCheckQuery,
  type OkResponse,
  SelectedEnvironment,
  UpdateEnvironmentRequest,
} from '@runvey/contracts';
import { type Request, Router } from 'express';
import type { AuditSink } from '../auth/audit.ts';
import { requireSignedIn } from '../auth/middleware.ts';
import type { Db } from '../db/client.ts';
import { checkEnvironment } from '../execution/environment-check.ts';
import { parseBody } from '../middleware/validate.ts';
import type { Keyring } from '../security/encryption.ts';
import { EnvironmentService } from '../services/environment-service.ts';

const idOf = (req: Request) => (typeof req.params.id === 'string' ? req.params.id : '');

// Environments of the request's workspace (resolved by `authorize`) and the caller's selection.
export function environmentsRouter(deps: { db: Db; keyring: Keyring; audit: AuditSink }): Router {
  const service = new EnvironmentService(deps.db, deps.keyring, deps.audit);
  const router = Router();

  router.get('/environments', async (_req, res) => {
    res.json(await service.list());
  });

  router.post('/environments', async (req, res) => {
    res.status(201).json(await service.create(parseBody(CreateEnvironmentRequest, req.body)));
  });

  router.get('/environments/:id', async (req, res) => {
    res.json(await service.get(idOf(req)));
  });

  router.patch('/environments/:id', async (req, res) => {
    res.json(await service.update(idOf(req), parseBody(UpdateEnvironmentRequest, req.body)));
  });

  // What the environment lacks for a test; "none" checks running with no environment.
  router.get('/environments/:id/check', async (req, res) => {
    const q = parseBody(EnvironmentCheckQuery, req.query);
    const id = idOf(req);
    const env = id === 'none' ? undefined : await service.forUse(id);
    const inputs = (q.inputs ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    res.json(await checkEnvironment({ kind: q.kind, id: q.id }, env, deps, inputs));
  });

  router.post('/environments/:id/duplicate', async (req, res) => {
    res.status(201).json(await service.duplicate(idOf(req)));
  });

  router.delete('/environments/:id', async (req, res) => {
    await service.delete(idOf(req));
    const body: OkResponse = { ok: true };
    res.json(body);
  });

  router.get('/preferences/environment', async (_req, res) => {
    const body: SelectedEnvironment = {
      environmentId: await service.selected(requireSignedIn(res).user.id),
    };
    res.json(body);
  });

  router.put('/preferences/environment', async (req, res) => {
    const { environmentId } = parseBody(SelectedEnvironment, req.body);
    const body: SelectedEnvironment = {
      environmentId: await service.select(requireSignedIn(res).user.id, environmentId),
    };
    res.json(body);
  });

  return router;
}
