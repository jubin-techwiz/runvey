import {
  type OkResponse,
  ResumeRunRequest,
  RunListQuery,
  StartRunRequest,
} from '@runvey/contracts';
import { type Request, Router } from 'express';
import { requireSignedIn } from '../auth/middleware.ts';
import type { RunEventHub } from '../execution/run-events.ts';
import type { RunService } from '../execution/run-service.ts';
import { parseBody } from '../middleware/validate.ts';
import type { WorkspaceDirectory } from '../repositories/workspace-directory.ts';

const idOf = (req: Request) => (typeof req.params.id === 'string' ? req.params.id : '');
const ok: OkResponse = { ok: true };
const FINISHED = new Set(['passed', 'failed', 'error', 'cancelled']);

export type LiveEventOptions = {
  heartbeatMs?: number;
  // How often an open stream checks the caller still has access to the workspace.
  accessCheckMs?: number;
};

// Where to resume: Last-Event-ID (sent by EventSource on reconnect), else ?after=.
function resumeAfter(req: Request): number {
  const header = req.headers['last-event-id'];
  const raw = (Array.isArray(header) ? header[0] : header) ?? req.query.after;
  const n = typeof raw === 'string' ? Number.parseInt(raw, 10) : 0;
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

// Starting, following, cancelling and deleting runs in the request's workspace.
export function runsRouter(deps: {
  runs: RunService;
  hub: RunEventHub;
  directory: WorkspaceDirectory;
  live?: LiveEventOptions;
}): Router {
  const s = deps.runs;
  const heartbeatMs = deps.live?.heartbeatMs ?? 15_000;
  const accessCheckMs = deps.live?.accessCheckMs ?? 15_000;
  const router = Router();

  // Live progress as server-sent events. The workspace is in the path because EventSource can't
  // send headers; `authorize` has already checked the caller can read it.
  router.get('/workspaces/:workspaceId/runs/:runId/events', async (req, res) => {
    const userId = requireSignedIn(res).user.id;
    const workspaceId = String(req.params.workspaceId);
    const runId = String(req.params.runId);
    const run = await s.summary(runId);

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      // Proxies (nginx) would otherwise hold events back.
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    // Finished and no longer buffered: one run-complete, and the client loads the run.
    if (FINISHED.has(run.status) && !deps.hub.has(runId)) {
      res.end(`data: ${JSON.stringify({ type: 'run-complete', run })}\n\n`);
      return;
    }

    let closed = false;
    let stop: (() => void) | undefined;
    const timers: NodeJS.Timeout[] = [];
    const end = () => {
      if (closed) return;
      closed = true;
      stop?.();
      for (const timer of timers) clearInterval(timer);
      res.end();
    };
    // The client went away (res, not req: a request's close fires once its body is read).
    res.on('close', end);
    stop = deps.hub.subscribe(runId, resumeAfter(req), (id, event) => {
      if (closed) return;
      res.write(`id: ${id}\ndata: ${JSON.stringify(event)}\n\n`);
      if (event.type === 'run-complete') end();
    });
    // The replay already reached run-complete.
    if (closed) {
      stop();
      return;
    }
    timers.push(
      setInterval(() => res.write(':heartbeat\n\n'), heartbeatMs),
      setInterval(() => {
        deps.directory
          .access(userId, workspaceId)
          .then((found) => {
            if (!found) end();
          })
          .catch(end);
      }, accessCheckMs),
    );
  });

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
  router.post('/runs/:id/resume', async (req, res) => {
    const input = parseBody(ResumeRunRequest, req.body ?? {});
    res.status(202).json(await s.resume(requireSignedIn(res).user.id, idOf(req), input));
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
