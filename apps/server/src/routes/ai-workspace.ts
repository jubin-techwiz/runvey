import { UpdateWorkspaceAiSettingsRequest } from '@runvey/contracts';
import { type NextFunction, type Request, type Response, Router } from 'express';
import { toHttpError } from '../ai/errors.ts';
import { requireWorkspace } from '../context/request-context.ts';
import { parseBody } from '../middleware/validate.ts';
import type { AiSettingsService } from '../services/ai-settings-service.ts';

// AI in the request's workspace: whether it is available, its switch, and this month's usage.
export function aiWorkspaceRouter(deps: { ai: AiSettingsService }): Router {
  const { ai } = deps;
  const router = Router();
  const ws = () => requireWorkspace().workspaceId;

  router.get('/ai/status', async (_req, res) => {
    res.json(await ai.status(ws()));
  });

  router.get('/ai/settings', async (_req, res) => {
    res.json(await ai.workspaceSettings(ws()));
  });

  router.patch('/ai/settings', async (req, res) => {
    const { enabled } = parseBody(UpdateWorkspaceAiSettingsRequest, req.body);
    res.json(await ai.setEnabled(ws(), enabled));
  });

  router.get('/ai/usage', async (_req, res) => {
    res.json(await ai.usage(ws()));
  });

  router.use((err: unknown, _req: Request, _res: Response, next: NextFunction) => {
    next(toHttpError(err));
  });
  return router;
}
