import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import net from 'node:net';
import type { CDPSession, Page } from 'playwright-core';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { BrowserPool } from '../src/browser/browser-pool.ts';
import { RunLiveViews } from '../src/live/run-live-view.ts';
import { createNetGuard } from '../src/security/net-guard.ts';
import { startWebApp, type WebApp } from './fixtures/web-app.ts';
import {
  type AuthTestApp,
  invitePerson,
  makeAuthApp,
  OWNER,
  sessionCookie,
  setUpOwner,
  workspacesOf,
} from './support/auth.ts';

// Live views over the API's WebSocket endpoint: a real ws client against a listening server, a
// real run in headless Chromium against the fixture pages.

type Agent = ReturnType<typeof request.agent>;
type Message = { type: string; url?: string };
const FINAL = new Set(['passed', 'failed', 'error', 'cancelled']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);

const guard = createNetGuard({
  blockPrivateNetworks: false,
  allowedPrivateHosts: [],
  maxResponseBytes: 10 * 1024 * 1024,
});

let web: WebApp;
let pool: BrowserPool;
beforeAll(async () => {
  web = await startWebApp();
  pool = new BrowserPool({ guard, sandbox: 'auto', logger: { info() {}, warn() {}, error() {} } });
});
afterAll(async () => {
  await pool.close();
  await web.close();
});

// One viewer: what it received, and how it ended.
type Viewer = {
  ws: WebSocket;
  frames: Buffer[];
  messages: Message[];
  closed: Promise<{ code: number }>;
};

describe('live views', () => {
  let t: AuthTestApp;
  let server: http.Server;
  let base: string;
  let owner: Agent;
  let cookie: string;
  let workspace: string;
  const viewers: WebSocket[] = [];

  const setUp = async (liveViews?: RunLiveViews) => {
    t = await makeAuthApp({}, undefined, undefined, {
      browserPool: pool,
      ...(liveViews ? { liveViews } : {}),
    });
    owner = (await setUpOwner(t)).agent;
    workspace = (await workspacesOf(owner)).personal.id;
    server = http.createServer(t.app);
    (t.app.locals.attachLiveSockets as (s: http.Server) => void)(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    cookie = await signIn(OWNER.username, OWNER.password);
  };
  afterEach(async () => {
    vi.useRealTimers();
    for (const ws of viewers.splice(0)) ws.terminate();
    await new Promise((r) => server?.close(r));
    await t?.db.close();
  });

  // A second session for the owner, whose cookie the socket sends.
  const signIn = async (username: string, password: string) => {
    const res = await request(t.app)
      .post('/api/auth/login')
      .send({ login: username, password })
      .expect(200);
    const found = sessionCookie(res);
    if (!found) throw new Error('no session cookie');
    return found.split(';')[0] as string;
  };

  const watch = (
    path: string,
    opts: { cookie?: string; origin?: string; workspaceId?: string } = {},
  ): Viewer => {
    const ws = new WebSocket(
      `ws://${base}/api/live/${path}?workspace=${opts.workspaceId ?? workspace}`,
      {
        origin: opts.origin ?? `http://${base}`,
        headers: { cookie: opts.cookie ?? cookie },
      },
    );
    viewers.push(ws);
    const viewer: Viewer = {
      ws,
      frames: [],
      messages: [],
      closed: new Promise((resolve) => {
        ws.on('close', (code) => resolve({ code }));
        ws.on('error', () => resolve({ code: -1 }));
        ws.on('unexpected-response', (_req, res) => resolve({ code: res.statusCode ?? 0 }));
      }),
    };
    ws.on('message', (data, isBinary) => {
      if (isBinary) viewer.frames.push(data as Buffer);
      else viewer.messages.push(JSON.parse(String(data)) as Message);
    });
    return viewer;
  };

  const until = async (check: () => boolean, what: string, ms = 20_000) => {
    const end = Date.now() + ms;
    while (!check()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await sleep(25);
    }
  };

  let n = 0;
  const startRun = async (actions: unknown[]) => {
    const flow = await owner
      .post('/api/workflows')
      .send({
        name: `Flow ${++n}`,
        steps: [{ id: `b${n}`, name: 'Browser', type: 'browser', browser: { actions } }],
      })
      .expect(201);
    return (
      await owner
        .post('/api/runs')
        .send({ target: { kind: 'workflow', id: flow.body.id } })
        .expect(202)
    ).body.runId as string;
  };
  const finished = async (id: string) => {
    for (let i = 0; i < 1200; i++) {
      const res = await owner.get(`/api/runs/${id}`).expect(200);
      if (FINAL.has(res.body.status)) return res.body;
      await sleep(25);
    }
    throw new Error(`run ${id} did not finish`);
  };
  const longRun = () =>
    startRun([
      { type: 'navigate', url: `${web.url}/login` },
      { type: 'waitForTimeout', ms: 30_000 },
    ]);

  it('a member watches a running browser step', async () => {
    await setUp();
    const runId = await startRun([
      { type: 'navigate', url: `${web.url}/login` },
      { type: 'waitForTimeout', ms: 1500 },
      { type: 'click', selector: '#open-help' },
      { type: 'waitForPopup', urlContains: '/help' },
      { type: 'switchToPopup', urlContains: '/help' },
      { type: 'waitForTimeout', ms: 1500 },
    ]);
    const viewer = watch(`runs/${runId}`);
    await until(() => viewer.frames.length > 0, 'a frame');
    expect(viewer.frames[0]?.subarray(0, 3)).toEqual(JPEG);
    await until(
      () => viewer.messages.some((m) => m.type === 'page' && m.url?.endsWith('/help')),
      'the popup page',
    );
    // The run ending ends the view.
    expect((await finished(runId)).status).toBe('passed');
    expect((await viewer.closed).code).toBe(1000);
    expect(viewer.messages.at(-1)).toEqual({ type: 'ended' });
  });

  it('live views refuse other workspaces', async () => {
    await setUp();
    const runId = await longRun();
    // Someone who is in a team workspace of the owner's, but not in the owner's personal one.
    const team = await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201);
    await invitePerson(t, owner, 'bea', { workspaceId: team.body.id, role: 'editor' });
    const bea = await signIn('bea', 'a sturdy long passphrase');

    const theirs = watch(`runs/${runId}`, { cookie: bea });
    const inTeam = watch(`runs/${runId}`, { cookie: bea, workspaceId: team.body.id });
    const unknown = watch(`runs/${crypto.randomUUID()}`);
    const recording = watch(`recordings/${crypto.randomUUID()}`);
    expect((await theirs.closed).code).toBe(4404);
    expect((await inTeam.closed).code).toBe(4404);
    expect((await unknown.closed).code).toBe(4404);
    expect((await recording.closed).code).toBe(4404);
    // The run's own workspace, signed out: expired, not "not found".
    const signedOut = watch(`runs/${runId}`, { cookie: 'runvey_sid=nope' });
    expect((await signedOut.closed).code).toBe(4401);
    for (const v of [theirs, inTeam, unknown]) expect(v.frames).toHaveLength(0);

    await owner.post(`/api/runs/${runId}/cancel`).expect(200);
    await finished(runId);
  });

  it('a signed-out viewer is disconnected', async () => {
    await setUp();
    const runId = await longRun();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const viewer = watch(`runs/${runId}`);
    await until(() => viewer.messages.length > 0, 'the first message');

    await request(t.app).post('/api/auth/logout').set('cookie', cookie).expect(200);
    await vi.advanceTimersByTimeAsync(16_000);
    const closed = await Promise.race([viewer.closed, sleep(5000).then(() => ({ code: 0 }))]);
    expect(closed.code).toBe(4401);
    vi.useRealTimers();

    await owner.post(`/api/runs/${runId}/cancel`).expect(200);
    await finished(runId);
  });

  it('a malformed handshake is refused and the server stays up', async () => {
    await setUp();
    const [host, port] = base.split(':');
    const raw = (path: string) =>
      new Promise<string>((resolve) => {
        const sock = net.connect(Number(port), host as string, () => {
          sock.write(
            `GET ${path} HTTP/1.1\r\nHost: ${base}\r\nOrigin: http://${base}\r\n` +
              'Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n' +
              `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n\r\n`,
          );
        });
        let got = '';
        sock.on('data', (d) => {
          got += d.toString();
        });
        sock.on('close', () => resolve(got));
        sock.on('error', () => resolve(got));
      });
    expect(await raw('//')).toMatch(/^HTTP\/1\.1 404/);
    expect(await raw('/api/live/runs/%E0%A4%A')).toMatch(/^HTTP\/1\.1 404/);
    const health = await fetch(`http://${base}/api/health`);
    expect(health.status).toBe(200);
  });

  it('a foreign Origin is refused', async () => {
    await setUp();
    const runId = await longRun();
    const viewer = watch(`runs/${runId}`, { origin: 'https://evil.example' });
    expect((await viewer.closed).code).toBe(403);
    expect(viewer.frames).toHaveLength(0);

    await owner.post(`/api/runs/${runId}/cancel`).expect(200);
    await finished(runId);
  });

  it('the screencast stops when the last viewer leaves', async () => {
    const sent: string[] = [];
    const openSession = async (page: Page): Promise<CDPSession> => {
      const session = await page.context().newCDPSession(page);
      const send = session.send.bind(session);
      session.send = ((method: string, params?: object) => {
        sent.push(method);
        return send(method as never, params as never);
      }) as CDPSession['send'];
      return session;
    };
    await setUp(new RunLiveViews({ openSession }));
    const runId = await longRun();

    const first = watch(`runs/${runId}`);
    const second = watch(`runs/${runId}`);
    await until(() => first.frames.length > 0 && second.frames.length > 0, 'frames');
    expect(sent.filter((m) => m === 'Page.startScreencast')).toHaveLength(1);
    first.ws.close();
    await first.closed;
    await sleep(300);
    expect(sent).not.toContain('Page.stopScreencast');
    second.ws.close();
    await second.closed;
    await until(() => sent.includes('Page.stopScreencast'), 'the screencast to stop', 5000);

    await owner.post(`/api/runs/${runId}/cancel`).expect(200);
    await finished(runId);
  });
});
