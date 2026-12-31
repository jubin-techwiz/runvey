import {
  CaptureRunRequest,
  CreateFromDraftRequest,
  CreateWorkflowRequest,
  DraftFromRecordingRequest,
  DraftFromRunRequest,
  PreviewRunRequest,
} from '@runvey/contracts';
import { type Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  type DraftDeps,
  draftFromCapture,
  draftFromRecording,
  draftFromRun,
} from '../api-draft/capture-run.ts';
import type { PreviewRunner } from '../api-draft/preview-run.ts';
import { draftToWorkflow } from '../api-draft/to-steps.ts';
import { requireSignedIn } from '../auth/middleware.ts';
import { badRequest, rateLimited } from '../errors.ts';
import { parseBody } from '../middleware/validate.ts';

// API workflow drafts from a browser flow (ADR-0012). Every route needs `write`, and they share a
// limit per person: a capture runs a browser and a preview sends requests.

export const DRAFT_LIMIT_PER_MINUTE = 30;

export function apiDraftsRouter(deps: DraftDeps & { preview: PreviewRunner }): Router {
  const router = Router();
  const limit = rateLimit({
    windowMs: 60_000,
    limit: DRAFT_LIMIT_PER_MINUTE,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (_req, res) => requireSignedIn(res as Response).user.id,
    handler: (_req, _res, next) =>
      next(rateLimited('Too many API draft requests. Wait a minute and try again.')),
  });
  const userOf = (res: Response) => requireSignedIn(res).user.id;

  router.post('/recordings/:id/api-draft', limit, (req, res) => {
    parseBody(DraftFromRecordingRequest, req.body ?? {});
    res.json(draftFromRecording(deps.recorder, String(req.params.id)));
  });
  router.post('/api-drafts/from-run', limit, async (req, res) => {
    res.json(await draftFromRun(deps.runs, parseBody(DraftFromRunRequest, req.body)));
  });
  router.post('/api-drafts/capture-run', limit, async (req, res) => {
    const input = parseBody(CaptureRunRequest, req.body);
    res.json(await draftFromCapture(deps, userOf(res), input, String(req.id)));
  });
  router.post('/api-drafts/preview-run', limit, async (req, res) => {
    const input = parseBody(PreviewRunRequest, req.body);
    // A person who leaves stops the preview before its next call.
    const stop = new AbortController();
    res.on('close', () => stop.abort());
    res.json(await deps.preview.run(userOf(res), input, stop.signal));
  });
  router.post('/api-drafts/create', limit, async (req, res) => {
    const { draft, name } = parseBody(CreateFromDraftRequest, req.body);
    if (!draft.calls.some((c) => c.include))
      throw badRequest('Select at least one call to make a workflow from.');
    const input = parseBody(CreateWorkflowRequest, draftToWorkflow(name, draft));
    const { user } = requireSignedIn(res);
    res
      .status(201)
      .json(await deps.library.createWorkflow(input, { id: user.id, name: user.displayName }));
  });

  return router;
}
