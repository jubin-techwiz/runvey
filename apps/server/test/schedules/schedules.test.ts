import type request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nextRunAfter } from '../../src/util/cron.ts';
import { type AuthTestApp, invitePerson, makeAuthApp, setUpOwner } from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';

describe('schedules', () => {
  let t: AuthTestApp;
  let owner: Agent;
  beforeEach(async () => {
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
  });
  afterEach(() => t.db.close());

  const testCase = async (agent: Agent = owner, workspaceId?: string) => {
    const req = agent.post('/api/test-cases');
    const res = await (workspaceId ? req.set(WS, workspaceId) : req)
      .send({ name: 'Ping', request: { method: 'GET', url: 'https://example.test/ok' } })
      .expect(201);
    return res.body.id as string;
  };
  const environment = async (body: Record<string, unknown> = {}) =>
    (
      await owner
        .post('/api/environments')
        .send({ name: 'Staging', ...body })
        .expect(201)
    ).body.id as string;
  const body = (id: string, over: Record<string, unknown> = {}) => ({
    name: 'Nightly smoke',
    target: { kind: 'test-case', id },
    cron: '0 9 * * *',
    timezone: 'Europe/London',
    ...over,
  });
  const create = (b: object, agent: Agent = owner) => agent.post('/api/schedules').send(b);

  it('creates a schedule with the defaults and its next run', async () => {
    const id = await testCase();
    const before = new Date();
    const res = await create(body(id)).expect(201);
    const after = new Date();
    expect(res.body).toMatchObject({
      name: 'Nightly smoke',
      description: '',
      enabled: true,
      target: { kind: 'test-case', id },
      targetName: 'Ping',
      targetMissing: false,
      environmentId: null,
      overlap: 'skip',
      catchUp: 'skip',
      retention: { keepRuns: 50, keepFailedDays: 30 },
      notify: { channelIds: [], on: 'state-change', afterFailures: 1 },
      lastRun: null,
      consecutiveFailures: 0,
      alertState: 'ok',
    });
    const options = [before, after].map((d) =>
      nextRunAfter('0 9 * * *', 'Europe/London', d)?.toISOString(),
    );
    expect(options).toContain(res.body.nextRunAt);
    await owner.get(`/api/schedules/${res.body.id}`).expect(200);
    expect((await owner.get('/api/schedules').expect(200)).body.schedules).toHaveLength(1);
  });

  it('a disabled schedule has no next run, and turning it on sets one', async () => {
    const id = await testCase();
    const off = await create(body(id, { enabled: false })).expect(201);
    expect(off.body.nextRunAt).toBeNull();
    const on = await owner
      .patch(`/api/schedules/${off.body.id}`)
      .send({ enabled: true })
      .expect(200);
    expect(on.body.nextRunAt).not.toBeNull();
  });

  it('refuses an invalid cron or time zone with the reason', async () => {
    const id = await testCase();
    const cron = await create(body(id, { cron: '0 0 31 2 *' })).expect(400);
    expect(cron.body.error.message).toMatch(/never runs/);
    const zone = await create(body(id, { timezone: 'Mars/Phobos' })).expect(400);
    expect(zone.body.error.message).toMatch(/time zone/);
    const made = await create(body(id)).expect(201);
    const patched = await owner
      .patch(`/api/schedules/${made.body.id}`)
      .send({ cron: '* * * * * *' })
      .expect(400);
    expect(patched.body.error.message).toMatch(/5 fields/);
  });

  it('refuses a target or environment that does not exist', async () => {
    const id = await testCase();
    await create(body('nope')).expect(404);
    await create(body(id, { environmentId: 'nope' })).expect(404);
  });

  it('asks before scheduling on a protected environment', async () => {
    const id = await testCase();
    const environmentId = await environment({ name: 'Production', protected: true });
    const refused = await create(body(id, { environmentId })).expect(409);
    expect(refused.body.error.message).toBe(
      'This is a production environment. Confirm to send the request.',
    );
    await create(body(id, { environmentId, confirmProduction: true })).expect(201);
    const staging = await environment();
    const made = await create(body(id, { environmentId: staging })).expect(201);
    await owner.patch(`/api/schedules/${made.body.id}`).send({ environmentId }).expect(409);
  });

  it('changes only the nested fields sent', async () => {
    const id = await testCase();
    const made = await create(
      body(id, { retention: { keepRuns: 20, keepFailedDays: 7 }, notify: { afterFailures: 3 } }),
    ).expect(201);
    const sid = made.body.id;
    const kept = await owner
      .patch(`/api/schedules/${sid}`)
      .send({ retention: { keepRuns: 5 } })
      .expect(200);
    expect(kept.body.retention).toEqual({ keepRuns: 5, keepFailedDays: 7 });
    const notify = await owner
      .patch(`/api/schedules/${sid}`)
      .send({ notify: { on: 'every-failure' } })
      .expect(200);
    expect(notify.body.notify).toEqual({ channelIds: [], on: 'every-failure', afterFailures: 3 });
  });

  it('lists a schedule whose target was deleted, marked missing', async () => {
    const id = await testCase();
    await create(body(id)).expect(201);
    await owner.delete(`/api/test-cases/${id}`).expect(200);
    const [only] = (await owner.get('/api/schedules').expect(200)).body.schedules;
    expect(only).toMatchObject({ targetMissing: true, targetName: null });
  });

  it('previews the next 5 runs, or why it never runs', async () => {
    const ok = await owner
      .get('/api/schedules/preview')
      .query({ cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' })
      .expect(200);
    expect(ok.body.valid).toBe(true);
    expect(ok.body.next).toHaveLength(5);
    const times = (ok.body.next as string[]).map((s) => Date.parse(s));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(times[0]).toBeGreaterThan(Date.now());
    const bad = await owner
      .get('/api/schedules/preview')
      .query({ cron: '0 0 31 2 *', timezone: 'UTC' })
      .expect(200);
    expect(bad.body).toEqual({ valid: false, message: expect.stringMatching(/never runs/) });
  });

  it('deletes a schedule', async () => {
    const id = await testCase();
    const made = await create(body(id)).expect(201);
    await owner.delete(`/api/schedules/${made.body.id}`).expect(200, { ok: true });
    await owner.get(`/api/schedules/${made.body.id}`).expect(404);
  });

  it('a viewer can list but not create; another workspace sees 404', async () => {
    const team = (await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201)).body.id;
    const id = await testCase(owner, team);
    const made = await owner.post('/api/schedules').set(WS, team).send(body(id)).expect(201);
    const viewer = await invitePerson(t, owner, 'val', { workspaceId: team, role: 'viewer' });
    await viewer.agent.get('/api/schedules').set(WS, team).expect(200);
    await viewer.agent.post('/api/schedules').set(WS, team).send(body(id)).expect(403);
    await viewer.agent
      .patch(`/api/schedules/${made.body.id}`)
      .set(WS, team)
      .send({ enabled: false })
      .expect(403);
    await owner.get(`/api/schedules/${made.body.id}`).expect(404);
    await owner.patch(`/api/schedules/${made.body.id}`).send({ enabled: false }).expect(404);
  });
});
