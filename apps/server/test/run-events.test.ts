import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RunEvent, RunSummary } from '@runvey/contracts';
import type request from 'supertest';
import supertest from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CreateAppOptions } from '../src/app.ts';
import { RunEventHub } from '../src/execution/run-events.ts';
import {
  type AuthTestApp,
  invitePerson,
  makeAuthApp,
  OWNER,
  sessionCookie,
  setUpOwner,
  workspacesOf,
} from './support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
type Got = { id: number | null; event: RunEvent };
const SECRET = 'Sup3r-Secret-Token-77';
const WS = 'x-runvey-workspace';

let base = '';
let release: () => void = () => {};
let held = Promise.resolve();
const server = http.createServer((req, res) => {
  if (req.url === '/hold') {
    held.then(() => res.writeHead(200).end('ok'));
    return;
  }
  res
    .writeHead(200, { 'content-type': 'application/json' })
    .end(
      JSON.stringify({ auth: req.headers.authorization ?? null, trace: req.headers['x-trace'] }),
    );
});
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 3000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(10);
  }
}

// Reads a text/event-stream response as it arrives.
function stream(agent: Agent, url: string, headers: Record<string, string> = {}) {
  const got: Got[] = [];
  let raw = '';
  let ended = false;
  const req = agent
    .get(url)
    .set(headers)
    .buffer(false)
    .parse((res, cb) => {
      res.setEncoding('utf8');
      let pending = '';
      res.on('data', (chunk: string) => {
        raw += chunk;
        pending += chunk;
        for (let at = pending.indexOf('\n\n'); at !== -1; at = pending.indexOf('\n\n')) {
          const block = pending.slice(0, at);
          pending = pending.slice(at + 2);
          const id = /^id: (\d+)$/m.exec(block);
          const data = /^data: (.*)$/m.exec(block);
          if (data?.[1]) got.push({ id: id ? Number(id[1]) : null, event: JSON.parse(data[1]) });
        }
      });
      res.on('end', () => {
        ended = true;
        cb(null, null);
      });
      // An aborted stream (the test hung up) is expected, not a failure.
      res.on('error', () => {
        ended = true;
      });
    });
  const response = req.then(
    (r) => r,
    (e: unknown) => e,
  );
  return { got, raw: () => raw, isEnded: () => ended, response, abort: () => req.abort() };
}

describe('run event hub', () => {
  const summary = { id: 'r1' } as RunSummary;

  it('progress is coalesced and dropped on completion', () => {
    const hub = new RunEventHub();
    const live: Got[] = [];
    hub.subscribe('r1', 0, (id, event) => live.push({ id, event }));
    const progress = (attempt: number): RunEvent => ({
      type: 'step-progress',
      path: [0],
      attempt,
      elapsedMs: attempt * 1000,
      lastStatus: 202,
      nextInMs: 1000,
    });
    hub.publish('r1', 'ws', { type: 'run-start', run: summary });
    hub.publish('r1', 'ws', { type: 'step-start', path: [0], name: 'Job', total: 1 });
    hub.publish('r1', 'ws', progress(1));
    hub.publish('r1', 'ws', progress(2));
    const replay = () => {
      const out: Got[] = [];
      hub.subscribe('r1', 0, (id, event) => out.push({ id, event }))();
      return out;
    };
    expect(replay().map((g) => [g.id, g.event.type])).toEqual([
      [1, 'run-start'],
      [2, 'step-start'],
      [4, 'step-progress'],
    ]);
    expect(live).toHaveLength(4);
    hub.publish('r1', 'ws', {
      type: 'step-complete',
      path: [0],
      step: {} as never,
    });
    expect(replay().map((g) => g.id)).toEqual([1, 2, 5]);
  });

  it("an unfinished run's live events are never swept", () => {
    let t = 0;
    const hub = new RunEventHub({ maxRuns: 3, now: () => t });
    const start = (id: string) =>
      hub.publish(id, 'ws', { type: 'run-start', run: { id } as RunSummary });
    start('long');
    t = 2 * 60 * 60_000 + 60_000;
    start('next');
    expect(hub.has('long')).toBe(true);

    // A finished buffer older than 30 s goes at the next sweep.
    start('done-old');
    hub.complete('done-old');
    t += 31_000;
    start('after');
    expect(hub.has('done-old')).toBe(false);
    expect(hub.has('long')).toBe(true);

    // Past the cap the oldest finished buffer goes, never an unfinished one.
    hub.complete('next');
    start('over');
    expect(hub.has('next')).toBe(false);
    expect([hub.has('long'), hub.has('after'), hub.has('over')]).toEqual([true, true, true]);
    start('more');
    expect([hub.has('long'), hub.has('after'), hub.has('over'), hub.has('more')]).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });
});

describe('live run progress', () => {
  let t: AuthTestApp;
  let owner: Agent;

  const setUp = async (live: CreateAppOptions['liveEvents'] = {}) => {
    t = await makeAuthApp({}, undefined, undefined, { liveEvents: live });
    owner = (await setUpOwner(t)).agent;
  };
  afterEach(async () => {
    release();
    await t?.db.close();
  });
  const hold = () => {
    held = new Promise<void>((r) => {
      release = r;
    });
  };

  const environment = async (ws?: string) => {
    const req = owner.post('/api/environments');
    if (ws) req.set(WS, ws);
    return (
      await req
        .send({
          name: 'Local',
          baseUrl: base,
          variables: [{ name: 'token', value: SECRET, secret: true }],
        })
        .expect(201)
    ).body.id as string;
  };
  const post = (path: string, body: object, ws?: string) => {
    const req = owner.post(path);
    if (ws) req.set(WS, ws);
    return req.send(body);
  };
  const runOf = async (body: Record<string, unknown>, ws?: string) =>
    (await post('/api/runs', body, ws).expect(202)).body.runId as string;
  const statusOf = async (id: string, ws?: string) => {
    const req = owner.get(`/api/runs/${id}`);
    if (ws) req.set(WS, ws);
    return (await req.expect(200)).body.status as string;
  };
  const finished = (id: string, ws?: string) =>
    until(async () => !['queued', 'running'].includes(await statusOf(id, ws)), `run ${id}`);
  const eventsUrl = (ws: string, runId: string) => `/api/workspaces/${ws}/runs/${runId}/events`;

  it('replays buffered events then streams live', async () => {
    await setUp();
    hold();
    const ws = (await workspacesOf(owner)).personal.id;
    const environmentId = await environment();
    const id = (
      await post('/api/test-cases', {
        name: 'Hold',
        request: { method: 'GET', url: '/hold' },
      }).expect(201)
    ).body.id;
    const runId = await runOf({ target: { kind: 'test-case', id }, environmentId });
    await until(async () => (await statusOf(runId)) === 'running', 'running');
    await sleep(50);

    const s = stream(owner, eventsUrl(ws, runId));
    await until(() => s.got.length >= 2, 'the replay');
    expect(s.got.map((g) => [g.id, g.event.type])).toEqual([
      [1, 'run-start'],
      [2, 'step-start'],
    ]);
    release();
    await until(s.isEnded, 'the stream to close');
    expect(s.got.map((g) => [g.id, g.event.type])).toEqual([
      [1, 'run-start'],
      [2, 'step-start'],
      [3, 'step-complete'],
      [4, 'run-complete'],
    ]);
    const res = (await s.response) as request.Response;
    expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-accel-buffering']).toBe('no');
  });

  it('reconnect resumes after the last event', async () => {
    await setUp();
    const ws = (await workspacesOf(owner)).personal.id;
    const step = (n: number) => ({
      id: `s${n}`,
      name: `Step ${n}`,
      type: 'transform',
      transform: { op: 'set-variable', variables: [{ name: `v${n}`, value: 'x' }] },
    });
    const flow = (
      await post('/api/workflows', { name: 'Flow', steps: [step(1), step(2), step(3)] }).expect(201)
    ).body.id;
    const runId = await runOf({ target: { kind: 'workflow', id: flow } });
    await finished(runId);

    const first = stream(owner, eventsUrl(ws, runId), { 'Last-Event-ID': '3' });
    await until(first.isEnded, 'the stream to close');
    expect(first.got.map((g) => g.id)).toEqual([4, 5, 6, 7, 8]);
    expect(first.got.at(-1)?.event.type).toBe('run-complete');
    const completes = first.got.filter((g) => g.event.type === 'step-complete');
    expect(completes.map((g) => (g.event as { path: number[] }).path)).toEqual([[1], [2]]);

    const second = stream(owner, `${eventsUrl(ws, runId)}?after=6`);
    await until(second.isEnded, 'the stream to close');
    expect(second.got.map((g) => g.id)).toEqual([7, 8]);
  });

  it('live events never carry a secret', async () => {
    await setUp();
    const team = (await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201)).body.id;
    const environmentId = await environment(team);
    const id = (
      await post(
        '/api/test-cases',
        {
          name: 'Auth',
          request: {
            method: 'GET',
            url: '/echo',
            headers: { Authorization: 'Bearer {{token}}', 'X-Trace': '{{token}}' },
          },
        },
        team,
      ).expect(201)
    ).body.id;
    const member = await invitePerson(t, owner, 'watcher', { workspaceId: team, role: 'viewer' });
    const runId = await runOf({ target: { kind: 'test-case', id }, environmentId }, team);
    await finished(runId, team);

    const s = stream(member.agent, eventsUrl(team, runId));
    await until(s.isEnded, 'the stream to close');
    expect(s.got.some((g) => g.event.type === 'step-complete')).toBe(true);
    expect(s.raw()).not.toContain(SECRET);
    expect(s.raw()).toContain('[REDACTED]');
  });

  it('a finished run sends run-complete and closes', async () => {
    await setUp({ keepMs: 0 });
    const ws = (await workspacesOf(owner)).personal.id;
    const environmentId = await environment();
    const id = (
      await post('/api/test-cases', {
        name: 'Ping',
        request: { method: 'GET', url: '/ok' },
      }).expect(201)
    ).body.id;
    const runId = await runOf({ target: { kind: 'test-case', id }, environmentId });
    await finished(runId);
    await sleep(20);

    const s = stream(owner, eventsUrl(ws, runId));
    await until(s.isEnded, 'the stream to close');
    expect(s.got).toHaveLength(1);
    expect(s.got[0]).toMatchObject({
      id: null,
      event: { type: 'run-complete', run: { id: runId, status: 'passed' } },
    });
  });

  it("a removed member's stream closes", async () => {
    await setUp({ accessCheckMs: 30 });
    hold();
    const team = (await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201)).body.id;
    const environmentId = await environment(team);
    const id = (
      await post(
        '/api/test-cases',
        { name: 'Hold', request: { method: 'GET', url: '/hold' } },
        team,
      ).expect(201)
    ).body.id;
    const member = await invitePerson(t, owner, 'leaver', { workspaceId: team, role: 'viewer' });
    const runId = await runOf({ target: { kind: 'test-case', id }, environmentId }, team);

    const s = stream(member.agent, eventsUrl(team, runId));
    await until(() => s.raw().length > 0 || s.got.length > 0, 'the stream to open');
    await owner.delete(`/api/workspaces/${team}/members/${member.user.id}`).expect(200);
    await until(s.isEnded, 'the stream to close');
    expect(await statusOf(runId, team)).toBe('running');
  });

  it('a client that goes away stops listening', async () => {
    await setUp();
    hold();
    const ws = (await workspacesOf(owner)).personal.id;
    const environmentId = await environment();
    const id = (
      await post('/api/test-cases', {
        name: 'Hold',
        request: { method: 'GET', url: '/hold' },
      }).expect(201)
    ).body.id;
    const runId = await runOf({ target: { kind: 'test-case', id }, environmentId });
    const hub = t.app.locals.runEventHub as RunEventHub;

    // A plain client, so hanging up is an ordinary socket close.
    const login = await supertest(t.app)
      .post('/api/auth/login')
      .send({ login: OWNER.username, password: OWNER.password })
      .expect(200);
    const cookie = (sessionCookie(login) ?? '').split(';')[0] ?? '';
    const app = t.app.listen(0, '127.0.0.1');
    await new Promise((r) => app.once('listening', r));
    const port = (app.address() as AddressInfo).port;
    const req = http.get({
      host: '127.0.0.1',
      port,
      path: eventsUrl(ws, runId),
      headers: { cookie },
    });
    req.on('error', () => {});
    req.on('response', (res) => res.on('error', () => {}));
    try {
      await until(() => hub.listenerCount(runId) === 1, 'the stream to subscribe');
      req.destroy();
      await until(() => hub.listenerCount(runId) === 0, 'the stream to unsubscribe');
    } finally {
      app.closeAllConnections();
      await new Promise((r) => app.close(r));
    }
  });

  it("another workspace's run is 404", async () => {
    await setUp();
    const team = (await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201)).body.id;
    const id = (
      await post('/api/test-cases', {
        name: 'Ping',
        request: { method: 'GET', url: `${base}/ok` },
      }).expect(201)
    ).body.id;
    const runId = await runOf({ target: { kind: 'test-case', id } });
    await finished(runId);
    await owner.get(eventsUrl(team, runId)).expect(404);
  });
});
