import {
  AiProbeMessageRequest,
  AiProbeRequest,
  AiProviderTestRequest,
  CreateAiProviderRequest,
  type OkResponse,
  UpdateAiProviderRequest,
  UpdateWorkspaceAiCapRequest,
} from '@runvey/contracts';
import { type NextFunction, type Request, type Response, Router } from 'express';
import { toHttpError, type WarnLogger } from '../ai/errors.ts';
import { signedIn } from '../auth/middleware.ts';
import { notFound } from '../errors.ts';
import { parseBody } from '../middleware/validate.ts';
import type { WorkspaceDirectory } from '../repositories/workspace-directory.ts';
import type { AiSettingsService } from '../services/ai-settings-service.ts';

const param = (req: Request, name: string) =>
  typeof req.params[name] === 'string' ? req.params[name] : '';

// Settings → AI for instance admins (level "instance" in ROUTE_LEVELS): providers and caps.
export function aiInstanceRouter(deps: {
  logger?: WarnLogger | undefined;
  ai: AiSettingsService;
  directory: WorkspaceDirectory;
}): Router {
  const { ai } = deps;
  const router = Router();
  const actor = (res: Response) => signedIn(res)?.user.id;
  const ok: OkResponse = { ok: true };

  router.get('/instance/ai/providers', async (_req, res) => {
    res.json({ providers: await ai.listProviders() });
  });

  router.post('/instance/ai/providers', async (req, res) => {
    res
      .status(201)
      .json(await ai.createProvider(parseBody(CreateAiProviderRequest, req.body), actor(res)));
  });

  router.patch('/instance/ai/providers/:id', async (req, res) => {
    res.json(
      await ai.updateProvider(
        param(req, 'id'),
        parseBody(UpdateAiProviderRequest, req.body),
        actor(res),
      ),
    );
  });

  router.delete('/instance/ai/providers/:id', async (req, res) => {
    await ai.deleteProvider(param(req, 'id'), actor(res));
    res.json(ok);
  });

  router.post('/instance/ai/providers/:id/test', async (req, res) => {
    const { prompt } = parseBody(AiProviderTestRequest, req.body);
    res.json(await ai.testMessage(param(req, 'id'), prompt));
  });

  // Before saving: the provider's models, and one short test message.
  router.post('/instance/ai/probe/models', async (req, res) => {
    res.json({ models: await ai.probeModels(parseBody(AiProbeRequest, req.body), actor(res)) });
  });

  router.post('/instance/ai/probe/message', async (req, res) => {
    res.json(await ai.probeMessage(parseBody(AiProbeMessageRequest, req.body), actor(res)));
  });

  const workspace = async (req: Request) => {
    const id = param(req, 'workspaceId');
    if (!(await deps.directory.findById(id))) throw notFound("This workspace doesn't exist.");
    return id;
  };

  router.get('/instance/ai/workspaces/:workspaceId', async (req, res) => {
    res.json(await ai.workspaceSettings(await workspace(req)));
  });

  router.patch('/instance/ai/workspaces/:workspaceId', async (req, res) => {
    const { monthlyTokenCap } = parseBody(UpdateWorkspaceAiCapRequest, req.body);
    res.json(await ai.setCap(await workspace(req), monthlyTokenCap));
  });

  router.use((err: unknown, _req: Request, _res: Response, next: NextFunction) => {
    next(toHttpError(err, { detail: true, logger: deps.logger }));
  });
  return router;
}
