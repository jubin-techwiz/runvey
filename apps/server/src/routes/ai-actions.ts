import { AiActionName, AiActionRequest } from '@runvey/contracts';
import { type NextFunction, type Request, type Response, Router } from 'express';
import type { AiActionService } from '../ai/actions.ts';
import { toHttpError, type WarnLogger } from '../ai/errors.ts';
import { requireWorkspace } from '../context/request-context.ts';
import { HttpError } from '../errors.ts';
import { parseBody } from '../middleware/validate.ts';

// POST /api/ai/actions/<action>: one route per action, because their permission levels differ.
export function aiActionsRouter(deps: {
  actions: AiActionService;
  logger?: WarnLogger | undefined;
}): Router {
  const router = Router();
  for (const name of AiActionName.options) {
    router.post(`/ai/actions/${name}`, async (req, res) => {
      const body = parseBody(AiActionRequest, { ...req.body, action: name });
      if (body.action !== name)
        throw new HttpError(400, 'VALIDATION_FAILED', 'The action does not match the URL.');
      const ctx = requireWorkspace();
      res.json(await deps.actions.run(ctx.workspaceId, ctx.userId ?? null, body));
    });
  }
  router.use((err: unknown, _req: Request, _res: Response, next: NextFunction) => {
    next(toHttpError(err, { logger: deps.logger }));
  });
  return router;
}
