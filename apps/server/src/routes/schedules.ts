import {
  CreateScheduleRequest,
  type OkResponse,
  SchedulePreviewQuery,
  UpdateScheduleRequest,
} from '@runvey/contracts';
import { type Request, Router } from 'express';
import type { AuditSink } from '../auth/audit.ts';
import { requireSignedIn } from '../auth/middleware.ts';
import type { Db } from '../db/client.ts';
import type { Scheduler } from '../execution/scheduler.ts';
import { parseBody } from '../middleware/validate.ts';
import type { Keyring } from '../security/encryption.ts';
import { ScheduleService } from '../services/schedule-service.ts';

const idOf = (req: Request) => (typeof req.params.id === 'string' ? req.params.id : '');

// Schedules of the request's workspace (resolved by `authorize`).
export function schedulesRouter(deps: {
  db: Db;
  keyring: Keyring;
  audit: AuditSink;
  scheduler: Scheduler;
  now?: () => Date;
}): Router {
  const service = new ScheduleService(deps);
  const router = Router();

  router.get('/schedules', async (_req, res) => {
    res.json(await service.list());
  });

  router.post('/schedules', async (req, res) => {
    res.status(201).json(await service.create(parseBody(CreateScheduleRequest, req.body)));
  });

  // Registered before /schedules/:id, so "preview" is never read as an id.
  router.get('/schedules/preview', (req, res) => {
    res.json(service.preview(parseBody(SchedulePreviewQuery, req.query)));
  });

  router.get('/schedules/:id', async (req, res) => {
    res.json(await service.get(idOf(req)));
  });

  router.patch('/schedules/:id', async (req, res) => {
    res.json(await service.update(idOf(req), parseBody(UpdateScheduleRequest, req.body)));
  });

  router.post('/schedules/:id/run', async (req, res) => {
    res.status(202).json(await deps.scheduler.runNow(idOf(req), requireSignedIn(res).user.id));
  });

  router.get('/schedules/:id/events', async (req, res) => {
    res.json(await service.eventsOf(idOf(req)));
  });

  router.delete('/schedules/:id', async (req, res) => {
    await service.delete(idOf(req));
    const body: OkResponse = { ok: true };
    res.json(body);
  });

  return router;
}
