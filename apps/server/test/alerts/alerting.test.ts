import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ScheduleAlerts } from '../../src/alerts/alerting.ts';
import type { Scheduler } from '../../src/execution/scheduler.ts';
import { startWebhookReceiver, type WebhookReceiver } from '../fixtures/webhook-receiver.ts';
import { type AuthTestApp, makeAuthApp, setUpOwner } from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The schedule's target: /check answers `answer`.
let base = '';
let answer = 200;
const target = http.createServer((_req, res) => {
  res.writeHead(answer).end('ok');
});
beforeAll(async () => {
  await new Promise<void>((r) => target.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
});
afterAll(async () => {
  target.closeAllConnections();
  await new Promise((r) => target.close(r));
});

type RunView = {
  id: string;
  status: string;
  alerts: Array<{
    channelId: string;
    channelName: string;
    kind: string;
    ok: boolean;
    error?: string;
    at: string;
  }> | null;
};

describe('alerts for scheduled runs', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let rx: WebhookReceiver;
  let now: Date;
  let scheduler: Scheduler;
  let alerts: ScheduleAlerts;

  beforeEach(async () => {
    answer = 200;
    due = 0;
    rx = await startWebhookReceiver();
    now = new Date('2026-12-31T08:59:00Z');
    t = await makeAuthApp(
      { RUNVEY_PUBLIC_URL: 'https://runvey.example.test' },
      undefined,
      undefined,
      { clock: () => now, alertDelivery: { timeoutMs: 1500, retryDelaysMs: [1, 1] } },
    );
    owner = (await setUpOwner(t)).agent;
    scheduler = t.app.locals.scheduler as Scheduler;
    alerts = t.app.locals.alerts as ScheduleAlerts;
  });
  afterEach(async () => {
    scheduler.stop();
    await rx.close();
    await settle();
    await t.db.close();
  });

  const channel = async (name = 'Ops room', over: Record<string, unknown> = {}) =>
    (
      await owner
        .post('/api/alert-channels')
        .send({
          name,
          type: 'webhook',
          webhook: { url: rx.url(`/${name.replace(/\s/g, '-')}`) },
          ...over,
        })
        .expect(201)
    ).body.id as string;
  const schedule = async (channelIds: string[], notify: Record<string, unknown> = {}) => {
    const testId = (
      await owner
        .post('/api/test-cases')
        .send({
          name: 'Ping',
          request: { method: 'GET', url: `${base}/check` },
          assertions: [{ type: 'status', op: 'equals', expected: 200 }],
        })
        .expect(201)
    ).body.id as string;
    return (
      await owner
        .post('/api/schedules')
        .send({
          name: 'Nightly smoke',
          target: { kind: 'test-case', id: testId },
          cron: '*/5 * * * *',
          timezone: 'UTC',
          notify: { channelIds, ...notify },
        })
        .expect(201)
    ).body.id as string;
  };
  const runsOf = async (id: string) =>
    (
      (await owner.get('/api/runs').query({ trigger: 'schedule', triggerRefId: id }).expect(200))
        .body.runs as RunView[]
    ).reverse();

  // Every run over and recorded on its schedule (alerts may still be on their way).
  async function runsDone() {
    for (let i = 0; i < 300; i++) {
      const res = await owner.get('/api/runs').query({ status: 'queued,running' });
      if (res.status !== 200 || res.body.total === 0) break;
      await sleep(10);
    }
    await scheduler?.idle();
  }
  async function settle() {
    await runsDone();
    await alerts?.idle();
  }
  // Just after the next due time (every five minutes from 09:00), then one tick.
  let due = 0;
  async function runOnce(status: number, wait = settle) {
    answer = status;
    due = due ? due + 5 * 60_000 : Date.parse('2026-12-31T09:00:00Z');
    now = new Date(due + 3000);
    await scheduler.tick();
    await wait();
  }

  it('alerts once when it starts failing and once when it recovers, on the runs that caused them', async () => {
    const ch = await channel();
    const id = await schedule([ch]);
    for (const status of [200, 500, 500, 500, 200, 200]) await runOnce(status);

    expect(rx.received.map((r) => (r.body as { event: string }).event)).toEqual([
      'schedule.failed',
      'schedule.recovered',
    ]);
    const runs = await runsOf(id);
    expect(runs.map((r) => r.status)).toEqual([
      'passed',
      'failed',
      'failed',
      'failed',
      'passed',
      'passed',
    ]);
    expect(runs.map((r) => r.alerts?.map((a) => a.kind) ?? null)).toEqual([
      null,
      ['failed'],
      null,
      null,
      ['recovered'],
      null,
    ]);
    expect(runs[1]?.alerts?.[0]).toMatchObject({
      channelId: ch,
      channelName: 'Ops room',
      ok: true,
    });
    const failed = rx.received[0]?.body as { links: Array<{ url: string }> };
    expect(failed.links.map((l) => l.url)).toEqual([
      `https://runvey.example.test/runs/${runs[1]?.id}`,
      `https://runvey.example.test/automation/schedules/${id}`,
    ]);
    const recovered = rx.received[1]?.body as { summary: string };
    expect(recovered.summary).toBe('Passing again after 3 failed runs.');
  });

  it('skips a disabled channel', async () => {
    const on = await channel('On');
    const off = await channel('Off', { enabled: false });
    const id = await schedule([on, off]);
    await runOnce(500);
    expect(rx.received.map((r) => r.path)).toEqual(['/On']);
    const [run] = await runsOf(id);
    expect(run?.alerts?.map((a) => a.channelId)).toEqual([on]);
  });

  it('records a channel that is down with a clean reason, and the schedule carries on', async () => {
    const ch = await channel();
    const id = await schedule([ch]);
    rx.answer({ status: 404 });
    await runOnce(500);
    const [run] = await runsOf(id);
    expect(run?.alerts).toEqual([
      expect.objectContaining({ ok: false, error: 'The server answered HTTP 404.' }),
    ]);
    const s = (await owner.get(`/api/schedules/${id}`).expect(200)).body;
    expect(s).toMatchObject({ alertState: 'failing', consecutiveFailures: 1 });
    expect(s.lastRun).toMatchObject({ runId: run?.id, status: 'failed' });
  });

  it('a webhook that hangs never holds up the schedule, and fails after the timeout', async () => {
    const ch = await channel();
    const id = await schedule([ch]);
    rx.answer('hang');
    await runOnce(500, runsDone);
    // The run is recorded and the next one starts while the alert is still waiting.
    await runOnce(500, runsDone);
    const runs = await runsOf(id);
    expect(runs).toHaveLength(2);
    expect(runs[0]?.alerts).toBeNull();
    await alerts.idle();
    const [first] = await runsOf(id);
    expect(first?.alerts).toEqual([
      expect.objectContaining({ ok: false, error: "The webhook didn't answer within 2 s." }),
    ]);
  });

  it('Run now sends nothing and leaves the alert state alone', async () => {
    const ch = await channel();
    const id = await schedule([ch]);
    answer = 500;
    await owner.post(`/api/schedules/${id}/run`).expect(202);
    await settle();
    expect(rx.received).toHaveLength(0);
    expect((await owner.get(`/api/schedules/${id}`).expect(200)).body.alertState).toBe('ok');
  });

  it('deleting a channel removes it from the schedules that listed it', async () => {
    const a = await channel('A');
    const b = await channel('B');
    const id = await schedule([a, b]);
    await owner.delete(`/api/alert-channels/${a}`).expect(200);
    const s = (await owner.get(`/api/schedules/${id}`).expect(200)).body;
    expect(s.notify.channelIds).toEqual([b]);
  });
});
