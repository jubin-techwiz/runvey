import {
  CreateAlertChannelRequest,
  type OkResponse,
  UpdateAlertChannelRequest,
} from '@runvey/contracts';
import { type Request, Router } from 'express';
import { AlertChannelService, type ChannelServiceDeps } from '../alerts/channel-service.ts';
import { parseBody } from '../middleware/validate.ts';

const idOf = (req: Request) => (typeof req.params.id === 'string' ? req.params.id : '');

// Alert channels of the request's workspace (resolved by `authorize`).
export function alertChannelsRouter(deps: ChannelServiceDeps): Router {
  const service = new AlertChannelService(deps);
  const router = Router();

  router.get('/alert-channels', async (_req, res) => {
    res.json(await service.list());
  });

  router.post('/alert-channels', async (req, res) => {
    res.status(201).json(await service.create(parseBody(CreateAlertChannelRequest, req.body)));
  });

  router.patch('/alert-channels/:id', async (req, res) => {
    res.json(await service.update(idOf(req), parseBody(UpdateAlertChannelRequest, req.body)));
  });

  router.delete('/alert-channels/:id', async (req, res) => {
    await service.delete(idOf(req));
    const body: OkResponse = { ok: true };
    res.json(body);
  });

  router.post('/alert-channels/:id/test', async (req, res) => {
    res.json(await service.test(idOf(req)));
  });

  return router;
}
