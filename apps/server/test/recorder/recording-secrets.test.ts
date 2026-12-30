import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { BrowserPool } from '../../src/browser/browser-pool.ts';
import { runInWorkspace } from '../../src/context/request-context.ts';
import type { RecorderService } from '../../src/recorder/recorder-service.ts';
import { EnvironmentRepository } from '../../src/repositories/environment-repository.ts';
import { SecretCodec } from '../../src/repositories/secret-codec.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import { RECORD_AT, startWebApp, type WebApp } from '../fixtures/web-app.ts';
import {
  type AuthTestApp,
  invitePerson,
  makeAuthApp,
  OWNER,
  sessionCookie,
  setUpOwner,
  workspacesOf,
} from '../support/auth.ts';
import { testKeyring } from '../support/keyring.ts';

// The recording review's save stage can put each recorded password into an environment as a
// secret variable, so the saved workflow runs without anyone typing it again.

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';
const PASSWORD = `Pw-${crypto.randomUUID()}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

const until = async (check: () => boolean | Promise<boolean>, what: string, ms = 20_000) => {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
};

describe('saving a recording’s passwords', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let workspace: string;
  let cookie: string;
  let server: http.Server | undefined;
  const sockets: WebSocket[] = [];

  const setUp = async () => {
    t = await makeAuthApp({}, undefined, undefined, { browserPool: pool });
    owner = (await setUpOwner(t)).agent;
    workspace = (await workspacesOf(owner)).personal.id;
    const login = await request(t.app)
      .post('/api/auth/login')
      .send({ login: OWNER.username, password: OWNER.password })
      .expect(200);
    cookie = (sessionCookie(login) ?? '').split(';')[0] as string;
  };
  afterEach(async () => {
    for (const ws of sockets.splice(0)) ws.terminate();
    if (server) await new Promise((r) => server?.close(r));
    server = undefined;
    await (t?.app.locals.recorder as RecorderService | undefined)?.close();
    await t?.db.close();
  });

  // Records typing PASSWORD into the page's password field, then stops.
  const recordPassword = async (): Promise<string> => {
    const id = (
      await owner
        .post('/api/recordings')
        .send({ startUrl: `${web.url}/record` })
        .expect(201)
    ).body.id as string;
    server = http.createServer(t.app);
    (t.app.locals.attachLiveSockets as (s: http.Server) => void)(server);
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const base = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    const ws = new WebSocket(`ws://${base}/api/live/recordings/${id}?workspace=${workspace}`, {
      origin: `http://${base}`,
      headers: { cookie },
    });
    sockets.push(ws);
    let frames = 0;
    ws.on('message', (_data, isBinary) => {
      if (isBinary) frames += 1;
    });
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    await until(() => frames > 0, 'the first frame');
    const send = (msg: unknown) =>
      new Promise<void>((resolve) => ws.send(JSON.stringify(msg), () => resolve()));
    const click = async (at: { x: number; y: number }) => {
      await send({ type: 'mouse', action: 'move', ...at });
      await send({ type: 'mouse', action: 'down', button: 'left', ...at });
      await send({ type: 'mouse', action: 'up', button: 'left', ...at });
      await sleep(150);
    };
    await click(RECORD_AT.password);
    await send({ type: 'text', text: PASSWORD });
    await sleep(100);
    await click(RECORD_AT.go);
    await until(async () => {
      const events = (await owner.get(`/api/recordings/${id}`).expect(200)).body.events as {
        type: string;
      }[];
      return events.some((e) => e.type === 'fill') && events.some((e) => e.type === 'click');
    }, 'the fill and the click');
    await owner.post(`/api/recordings/${id}/stop`).expect(200);
    return id;
  };

  const environment = async (variables: object[] = [], ws?: string) => {
    const req = owner.post('/api/environments');
    if (ws) req.set(WS, ws);
    return (
      await req
        .send({ name: `Local ${crypto.randomUUID()}`, baseUrl: web.url, variables })
        .expect(201)
    ).body.id as string;
  };
  const stored = (id: string) =>
    runInWorkspace(
      { workspaceId: workspace, role: 'owner', actor: { kind: 'system', name: 'test' } },
      () => new EnvironmentRepository(t.db.db, new SecretCodec(testKeyring)).findDecrypted(id),
    );

  it('a recorded password is saved to the environment as a secret, never echoed', async () => {
    await setUp();
    const id = await recordPassword();
    const environmentId = await environment();
    const res = await owner
      .post(`/api/recordings/${id}/secrets`)
      .send({ environmentId, names: ['password'] })
      .expect(200);
    expect(res.body).toEqual({ saved: ['password'], kept: [] });
    expect(JSON.stringify(res.body)).not.toContain(PASSWORD);
    const env = await stored(environmentId);
    expect(env?.variables).toContainEqual({ name: 'password', value: PASSWORD, secret: true });
    // Encrypted at rest.
    const raw = await t.db.db.execute(
      sql`select variables::text as v from environments where id = ${environmentId}`,
    );
    expect(JSON.stringify(raw)).not.toContain(PASSWORD);
    // And the API shows it as a secret, without its value.
    const shown = await owner.get(`/api/environments/${environmentId}`).expect(200);
    expect(JSON.stringify(shown.body)).not.toContain(PASSWORD);
  });

  it('an existing variable is kept, not overwritten', async () => {
    await setUp();
    const id = await recordPassword();
    const environmentId = await environment([{ name: 'password', value: 'already', secret: true }]);
    const res = await owner
      .post(`/api/recordings/${id}/secrets`)
      .send({ environmentId, names: ['password'] })
      .expect(200);
    expect(res.body).toEqual({ saved: [], kept: ['password'] });
    expect((await stored(environmentId))?.variables).toEqual([
      { name: 'password', value: 'already', secret: true },
    ]);
  });

  it('an unknown name is refused', async () => {
    await setUp();
    const id = await recordPassword();
    const environmentId = await environment();
    const res = await owner
      .post(`/api/recordings/${id}/secrets`)
      .send({ environmentId, names: ['password', 'password2'] })
      .expect(400);
    expect(res.body.error.message).toBe('No recorded value for {{password2}}.');
    expect((await stored(environmentId))?.variables).toEqual([]);
  });

  it("another workspace's environment is not found", async () => {
    await setUp();
    const team = (await owner.post('/api/workspaces').send({ name: 'QA team' }).expect(201)).body
      .id as string;
    const theirs = await environment([], team);
    const id = await recordPassword();
    await owner
      .post(`/api/recordings/${id}/secrets`)
      .send({ environmentId: theirs, names: ['password'] })
      .expect(404);
  });

  it('a viewer cannot save', async () => {
    await setUp();
    const team = (await owner.post('/api/workspaces').send({ name: 'QA team' }).expect(201)).body
      .id as string;
    const viewer = (await invitePerson(t, owner, 'vic', { workspaceId: team, role: 'viewer' }))
      .agent;
    await viewer
      .post('/api/recordings/any/secrets')
      .set(WS, team)
      .send({ environmentId: 'any', names: ['password'] })
      .expect(403);
  });

  it('deleting the recording drops its typed values', async () => {
    await setUp();
    const id = await recordPassword();
    const environmentId = await environment();
    await owner.delete(`/api/recordings/${id}`).expect(200);
    await owner
      .post(`/api/recordings/${id}/secrets`)
      .send({ environmentId, names: ['password'] })
      .expect(404);
    expect((await stored(environmentId))?.variables).toEqual([]);
  });
});
