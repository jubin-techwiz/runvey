import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { PASSWORD_MASK, type RecordedEvent, type RecordingEvent } from '@runvey/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { BrowserPool } from '../../src/browser/browser-pool.ts';
import { runInWorkspace } from '../../src/context/request-context.ts';
import type { RecorderService } from '../../src/recorder/recorder-service.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';
import { METADATA, RECORD_AT, SIGN_IN_AT, startWebApp, type WebApp } from '../fixtures/web-app.ts';
import {
  type AuthTestApp,
  invitePerson,
  makeAuthApp,
  OWNER,
  sessionCookie,
  setUpOwner,
  workspacesOf,
} from '../support/auth.ts';

// Recording a flow end to end: started over the API, driven through the live view's WebSocket with
// mouse and keyboard input, captured by the in-page script, and read back over the API and its
// event stream.

type Agent = ReturnType<typeof request.agent>;
const PASSWORD = 'Hunter2-Very-Secret';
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

describe('recordings', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let workspace: string;
  let cookie: string;
  let server: http.Server | undefined;
  const sockets: WebSocket[] = [];

  const setUp = async (recorder?: { now?: () => number }) => {
    t = await makeAuthApp({}, undefined, undefined, {
      browserPool: pool,
      ...(recorder ? { recorder } : {}),
    });
    owner = (await setUpOwner(t)).agent;
    workspace = (await workspacesOf(owner)).personal.id;
    // A second session of the owner's, for the event stream and the live view's socket.
    const login = await request(t.app)
      .post('/api/auth/login')
      .send({ login: OWNER.username, password: OWNER.password })
      .expect(200);
    cookie = (sessionCookie(login) ?? '').split(';')[0] as string;
  };
  afterEach(async () => {
    vi.useRealTimers();
    for (const ws of sockets.splice(0)) ws.terminate();
    if (server) await new Promise((r) => server?.close(r));
    server = undefined;
    await (t?.app.locals.recorder as RecorderService | undefined)?.close();
    await t?.db.close();
  });
  const recorder = () => t.app.locals.recorder as RecorderService;

  const start = (startUrl = `${web.url}/record`, agent = owner) =>
    agent.post('/api/recordings').send({ startUrl });

  // The recording's event stream, as the web app reads it.
  const stream = (id: string) => {
    const got: RecordingEvent[] = [];
    let raw = '';
    const req = request(t.app)
      .get(`/api/workspaces/${workspace}/recordings/${id}/stream`)
      .set('cookie', cookie)
      .buffer(false)
      .parse((res, cb) => {
        res.setEncoding('utf8');
        let pending = '';
        res.on('data', (chunk: string) => {
          raw += chunk;
          pending += chunk;
          for (let at = pending.indexOf('\n\n'); at !== -1; at = pending.indexOf('\n\n')) {
            const data = /^data: (.*)$/m.exec(pending.slice(0, at));
            pending = pending.slice(at + 2);
            if (data?.[1]) got.push(JSON.parse(data[1]) as RecordingEvent);
          }
        });
        res.on('end', () => cb(null, null));
        res.on('error', () => cb(null, null));
      });
    void req.then(
      () => {},
      () => {},
    );
    return { got, raw: () => raw, abort: () => req.abort() };
  };

  // The live view's socket, for sending input.
  const drive = async (id: string) => {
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
    const key = async (key: string, code: string) => {
      await send({ type: 'key', action: 'down', key, code });
      await send({ type: 'key', action: 'up', key, code });
      await sleep(100);
    };
    const text = async (value: string) => {
      await send({ type: 'text', text: value });
      await sleep(100);
    };
    return { click, key, text, send };
  };

  const live = (events: RecordedEvent[]) => events.filter((e) => !e.removed);
  const recordingOf = async (id: string) =>
    (await owner.get(`/api/recordings/${id}`).expect(200)).body as {
      status: string;
      events: RecordedEvent[];
    };

  it('a click, a fill and a select are captured with selectors and fallbacks', async () => {
    await setUp();
    const created = await start().expect(201);
    const id = created.body.id as string;
    expect(created.body).toMatchObject({ status: 'recording', startUrl: `${web.url}/record` });
    const view = await drive(id);

    await view.click(RECORD_AT.email);
    await view.text('ada@example.com');
    await view.click(RECORD_AT.plan); // blurs the email field: its fill is recorded
    await view.key('Escape', 'Escape');
    await view.key('p', 'KeyP'); // type-ahead picks "Pro"
    await view.click(RECORD_AT.go);
    // Junk is dropped, not applied.
    await view.send({ type: 'mouse', action: 'teleport', x: 1, y: 1 });
    await view.send('not json');

    await until(
      async () => live((await recordingOf(id)).events).some((e) => e.type === 'click'),
      'the click',
    );
    const events = live((await recordingOf(id)).events);
    expect(events.map((e) => e.type)).toEqual(['navigate', 'fill', 'select', 'click']);
    const [nav, fill, select, click] = events as [
      RecordedEvent,
      RecordedEvent,
      RecordedEvent,
      RecordedEvent,
    ];
    expect(nav.url).toBe(`${web.url}/record`);
    expect(fill).toMatchObject({ selector: '#email', value: 'ada@example.com' });
    expect(fill.fallbackSelectors).toEqual(
      expect.arrayContaining(['[name="email"]', '[aria-label="Email"]']),
    );
    expect(select).toMatchObject({ selector: '#plan', value: 'pro' });
    expect(click.selector).toBe('#go');
    expect(click.fallbackSelectors?.[0]).toBe('role=button[name="Go"]');
    expect(click.fallbackSelectors?.length).toBeLessThanOrEqual(3);

    // The page's screenshot after it loaded.
    await until(async () => (await recordingOf(id)).events[0]?.screenshot === true, 'a shot');
    const shot = await owner.get(`/api/recordings/${id}/screenshots/0`).expect(200);
    expect(shot.headers['content-type']).toBe('image/jpeg');

    // Removing an event keeps the numbering.
    await owner.delete(`/api/recordings/${id}/events/${click.seq}`).expect(200);
    const after = (await recordingOf(id)).events;
    expect(after.find((e) => e.seq === click.seq)?.removed).toBe(true);

    await owner.post(`/api/recordings/${id}/stop`).expect(200);
    expect((await recordingOf(id)).status).toBe('stopped');
    expect(recorder().open).toBe(0);
    await owner.delete(`/api/recordings/${id}`).expect(200);
    await owner.get(`/api/recordings/${id}`).expect(404);
  });

  it('a form sent with Enter keeps its last field and records the submit', async () => {
    await setUp();
    const id = (await start(`${web.url}/sign-in`).expect(201)).body.id as string;
    const view = await drive(id);
    await view.click(SIGN_IN_AT.email);
    await view.text('ada@example.com');
    await view.click(SIGN_IN_AT.password);
    await view.text('pw-123456');
    await view.key('Enter', 'Enter');
    await until(
      async () => live((await recordingOf(id)).events).some((e) => e.type === 'click'),
      'the submit',
    );
    const events = live((await recordingOf(id)).events);
    const kept = events.filter((e) => e.type !== 'navigate');
    expect(kept.map((e) => [e.type, e.selector])).toEqual([
      ['fill', '#email'],
      ['fill', '#password'],
      ['click', '#sign-in'],
    ]);
    await owner.post(`/api/recordings/${id}/stop`).expect(200);
  });

  it('a recorded password never reaches the web app', async () => {
    await setUp();
    const id = (await start().expect(201)).body.id as string;
    const events = stream(id);
    const view = await drive(id);
    await view.click(RECORD_AT.password);
    await view.text(PASSWORD);
    await view.click(RECORD_AT.go);

    await until(
      () => events.got.some((e) => e.type === 'event-added' && e.event.type === 'click'),
      'the click',
    );
    const fill = events.got.find((e) => e.type === 'event-added' && e.event.type === 'fill');
    expect(fill).toMatchObject({ event: { selector: '#password', value: PASSWORD_MASK } });
    const got = await owner.get(`/api/recordings/${id}`).expect(200);
    expect(JSON.stringify(got.body)).not.toContain(PASSWORD);
    expect(events.raw()).not.toContain(PASSWORD);
    expect(got.body.events.find((e: RecordedEvent) => e.type === 'fill').value).toBe(PASSWORD_MASK);

    // Held on the server, for the draft only.
    const seq = (fill as { event: RecordedEvent }).event.seq;
    const held = runInWorkspace(
      { workspaceId: workspace, role: 'owner', actor: { kind: 'system', name: 'test' } },
      () => recorder().typedValue(id, seq),
    );
    expect(held).toBe(PASSWORD);

    // Reviewed only once stopped.
    await owner.post(`/api/recordings/${id}/review`).expect(409);
    const stopped = await owner.post(`/api/recordings/${id}/stop`).expect(200);
    const review = await owner.post(`/api/recordings/${id}/review`).expect(200);
    expect(JSON.stringify(review.body)).not.toContain(PASSWORD);
    const fills = review.body.step.browser.actions.filter(
      (a: { type: string }) => a.type === 'fill',
    );
    expect(fills[0]).toMatchObject({ selector: '#password', value: '{{password}}' });
    expect(review.body.variables).toContainEqual(
      expect.objectContaining({ kind: 'password', secret: true, value: null }),
    );
    expect(JSON.stringify(stopped.body)).not.toContain(PASSWORD);
    await until(() => events.got.some((e) => e.type === 'stopped'), 'stopped');
    expect(events.raw()).not.toContain(PASSWORD);
    events.abort();
  });

  it('a recording cannot start on a forbidden address', async () => {
    await setUp();
    const res = await start(`http://${METADATA}/latest/meta-data/`).expect(400);
    expect(res.body.error.code).toBe('BLOCKED_DESTINATION');
    await start('file:///etc/passwd').expect(400);
    expect(recorder().open).toBe(0);
  });

  it('a sixth recording is refused', async () => {
    await setUp();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await start().expect(201)).body.id);
    const refused = await start().expect(409);
    expect(refused.body.error.message).toBe('Five recordings are already open. Stop one first.');
    // A stopped recording no longer holds a browser.
    await owner.post(`/api/recordings/${ids[0]}/stop`).expect(200);
    await start().expect(201);
  });

  it('abandoned recordings expire', async () => {
    let now = Date.now();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await setUp({ now: () => now });
    const id = (await start().expect(201)).body.id as string;
    const events = stream(id);
    await until(() => events.got.length > 0, 'the stream');
    expect(recorder().open).toBe(1);

    now += 3 * 60 * 60 * 1000 + 1;
    await vi.advanceTimersByTimeAsync(60_000);
    await until(() => recorder().open === 0, 'the browser to close');
    await owner.get(`/api/recordings/${id}`).expect(404);
    await until(
      () => events.got.some((e) => e.type === 'closed' && e.reason === 'expired'),
      'the closed event',
    );
  });

  it("another workspace's recording is not found", async () => {
    await setUp();
    const id = (await start().expect(201)).body.id as string;
    const team = await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201);
    const bea = await invitePerson(t, owner, 'bea', { workspaceId: team.body.id, role: 'editor' });
    await bea.agent
      .get(`/api/recordings/${id}`)
      .set('x-runvey-workspace', team.body.id)
      .expect(404);
    await bea.agent
      .post(`/api/recordings/${id}/stop`)
      .set('x-runvey-workspace', team.body.id)
      .expect(404);
    await owner.get(`/api/recordings/${id}`).set('x-runvey-workspace', team.body.id).expect(404);
    await owner.get(`/api/workspaces/${team.body.id}/recordings/${id}/stream`).expect(404);
    await owner.get(`/api/recordings/${id}`).expect(200);
  });
});
