import {
  type OkResponse,
  type SavedRecordingSecrets,
  SaveRecordingSecretsRequest,
  StartRecordingRequest,
} from '@runvey/contracts';
import { type Request, Router } from 'express';
import { requireSignedIn } from '../auth/middleware.ts';
import { requireWorkspace } from '../context/request-context.ts';
import { badRequest, notFound } from '../errors.ts';
import { parseBody } from '../middleware/validate.ts';
import type { RecorderService } from '../recorder/recorder-service.ts';
import type { WorkspaceDirectory } from '../repositories/workspace-directory.ts';
import type { EnvironmentService } from '../services/environment-service.ts';

const ok: OkResponse = { ok: true };
const idOf = (req: Request) => String(req.params.id);
const seqOf = (req: Request) => {
  const raw = String(req.params.seq);
  if (!/^\d{1,6}$/.test(raw)) throw notFound('No such recorded action.');
  return Number(raw);
};

// Recording a browser flow in the request's workspace. Every route needs `write`.
export function recordingsRouter(deps: {
  recorder: RecorderService;
  directory: WorkspaceDirectory;
  environments: EnvironmentService;
  heartbeatMs?: number;
  accessCheckMs?: number;
}): Router {
  const r = deps.recorder;
  const router = Router();

  router.post('/recordings', async (req, res) => {
    const input = parseBody(StartRecordingRequest, req.body);
    const userId = requireSignedIn(res).user.id;
    res.status(201).json(await r.start(userId, requireWorkspace().workspaceId, input));
  });
  router.get('/recordings/:id', (req, res) => {
    res.json(r.get(idOf(req)));
  });
  router.post('/recordings/:id/stop', async (req, res) => {
    res.json(await r.stop(idOf(req)));
  });
  router.post('/recordings/:id/review', (req, res) => {
    res.json(r.review(idOf(req)));
  });
  router.post('/recordings/:id/secrets', async (req, res) => {
    const input = parseBody(SaveRecordingSecretsRequest, req.body);
    const recorded = r.recordedSecrets(idOf(req));
    const values = input.names.map((name) => {
      const value = recorded.get(name);
      if (value === undefined) throw badRequest(`No recorded value for {{${name}}}.`);
      return { name, value };
    });
    const saved: SavedRecordingSecrets = await deps.environments.addSecrets(
      input.environmentId,
      values,
    );
    res.json(saved);
  });
  router.delete('/recordings/:id/events/:seq', (req, res) => {
    r.removeEvent(idOf(req), seqOf(req));
    res.json(ok);
  });
  router.get('/recordings/:id/screenshots/:seq', (req, res) => {
    const jpeg = r.screenshot(idOf(req), seqOf(req));
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(jpeg);
  });
  router.delete('/recordings/:id', async (req, res) => {
    await r.discard(idOf(req));
    res.json(ok);
  });

  // The recording's events as server-sent events. The workspace is in the path because
  // EventSource can't send headers; `authorize` has already checked the caller can write to it.
  router.get('/workspaces/:workspaceId/recordings/:id/stream', async (req, res) => {
    const userId = requireSignedIn(res).user.id;
    const workspaceId = String(req.params.workspaceId);
    const events = r.events(idOf(req));
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    const timers = [
      setInterval(() => res.write(':heartbeat\n\n'), deps.heartbeatMs ?? 15_000),
      setInterval(() => {
        deps.directory
          .access(userId, workspaceId)
          .then((found) => {
            if (!found) void events.return?.();
          })
          .catch(() => void events.return?.());
      }, deps.accessCheckMs ?? 15_000),
    ];
    res.on('close', () => void events.return?.());
    try {
      for await (const event of events) res.write(`data: ${JSON.stringify(event)}\n\n`);
    } finally {
      for (const timer of timers) clearInterval(timer);
      res.end();
    }
  });

  return router;
}
