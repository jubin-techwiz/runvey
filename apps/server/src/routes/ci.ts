import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type CiRun, CiRunQuery, type RunSummary, StartCiRunRequest } from '@runvey/contracts';
import { type Request, type Response, Router } from 'express';
import { apiTokenOf, requireScope } from '../auth/api-tokens.ts';
import { signedIn } from '../auth/middleware.ts';
import type { CiService } from '../ci/ci-service.ts';
import { notFound } from '../errors.ts';
import { parseBody } from '../middleware/validate.ts';

const idOf = (req: Request) => (typeof req.params.id === 'string' ? req.params.id : '');
const ACTIVE = new Set(['queued', 'running']);

// The script sits at the repository root (scripts/) in a checkout, and beside dist/ in the image.
const SCRIPT_PLACES = ['../../../../scripts/runvey-ci.sh', '../../scripts/runvey-ci.sh'];
let script: string | null | undefined;
function pipelineScript(): string | null {
  if (script !== undefined) return script;
  const found = SCRIPT_PLACES.map((p) => fileURLToPath(new URL(p, import.meta.url))).find((p) =>
    existsSync(p),
  );
  script = found ? readFileSync(found, 'utf8') : null;
  return script;
}

function view(run: RunSummary, base: string): CiRun {
  const statusUrl = `${base}/api/ci/runs/${run.id}`;
  return {
    id: run.id,
    status: run.status,
    finished: !ACTIVE.has(run.status),
    target: { kind: run.kind, id: run.refId, name: run.refName },
    environment: run.environment ? { id: run.environment.id, name: run.environment.name } : null,
    counts: run.counts,
    failure: run.failure ? { stepName: run.failure.stepName, message: run.failure.message } : null,
    durationMs: run.durationMs,
    statusUrl,
    junitUrl: `${statusUrl}/junit`,
    runUrl: `${base}/runs/${run.id}`,
  };
}

// The CI API: the only routes an API token is accepted on (see auth/api-tokens.ts). Reads need the
// read scope, starting and cancelling the run scope; signed-in members follow their role.
export function ciRouter(deps: { ci: CiService; publicUrl?: string | undefined }): Router {
  const router = Router();
  const publicUrl = deps.publicUrl?.replace(/\/+$/, '');
  const baseOf = (req: Request) =>
    publicUrl ?? `${req.protocol}://${req.get('host') ?? 'localhost'}`;
  const send = (req: Request, res: Response, run: RunSummary) => res.json(view(run, baseOf(req)));

  router.get('/ci/targets', requireScope('read'), async (_req, res) => {
    res.json(await deps.ci.targets());
  });

  router.post('/ci/runs', requireScope('run'), async (req, res) => {
    const token = apiTokenOf(res);
    const run = await deps.ci.start(parseBody(StartCiRunRequest, req.body), {
      token,
      userId: token ? undefined : signedIn(res)?.user.id,
    });
    res.status(202).location(`/api/ci/runs/${run.id}`);
    send(req, res, run);
  });

  router.get('/ci/runs/:id', requireScope('read'), async (req, res) => {
    const { wait } = parseBody(CiRunQuery, req.query);
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    send(req, res, await deps.ci.get(idOf(req), wait, gone.signal));
  });

  router.get('/ci/runs/:id/junit', requireScope('read'), async (req, res) => {
    const xml = await deps.ci.junit(idOf(req));
    res.type('application/xml').send(xml);
  });

  router.delete('/ci/runs/:id', requireScope('run'), async (req, res) => {
    send(req, res, await deps.ci.cancel(idOf(req)));
  });

  router.get('/ci/runvey-ci.sh', (_req, res) => {
    const text = pipelineScript();
    if (text === null) throw notFound('The pipeline script is not part of this installation.');
    res.type('text/x-shellscript').send(text);
  });

  return router;
}
