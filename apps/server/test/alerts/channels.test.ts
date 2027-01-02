import { EMAIL_NEEDS_SMTP } from '@runvey/contracts';
import { sql } from 'drizzle-orm';
import type request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Mail, Mailer } from '../../src/alerts/mailer.ts';
import { startWebhookReceiver, type WebhookReceiver } from '../fixtures/webhook-receiver.ts';
import { type AuthTestApp, makeAuthApp, setUpOwner } from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';

function recordingMailer(): Mailer & { sent: Mail[] } {
  const sent: Mail[] = [];
  return {
    available: true,
    sent,
    send: async (mail) => {
      sent.push(mail);
    },
  };
}

describe('alert channels', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let rx: WebhookReceiver;
  let mailer: ReturnType<typeof recordingMailer>;
  // The secret part of a chat webhook lives in its path.
  const SECRET = `T0${'x'.repeat(8)}/B0${'y'.repeat(8)}/${'z'.repeat(24)}`;

  beforeEach(async () => {
    rx = await startWebhookReceiver();
    mailer = recordingMailer();
    t = await makeAuthApp({}, undefined, undefined, { mailer });
    owner = (await setUpOwner(t)).agent;
  });
  afterEach(async () => {
    await rx.close();
    await t.db.close();
  });

  const webhook = (over: Record<string, unknown> = {}, hook: Record<string, unknown> = {}) =>
    owner.post('/api/alert-channels').send({
      name: 'Ops room',
      type: 'webhook',
      webhook: { url: rx.url(`/${SECRET}`), ...hook },
      ...over,
    });
  const email = (recipients: unknown) =>
    owner
      .post('/api/alert-channels')
      .send({ name: 'Team mail', type: 'email', email: { recipients } });

  it('creates a webhook channel and shows only its host', async () => {
    const res = await webhook({}, { format: 'slack' }).expect(201);
    expect(res.body).toMatchObject({
      name: 'Ops room',
      type: 'webhook',
      format: 'slack',
      host: new URL(rx.url()).host,
      recipients: [],
      enabled: true,
    });
    expect(res.body).not.toHaveProperty('url');
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    const list = await owner.get('/api/alert-channels').expect(200);
    expect(list.body.channels).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(SECRET);
  });

  it('defaults a webhook to the generic format', async () => {
    const res = await webhook().expect(201);
    expect(res.body.format).toBe('generic');
  });

  it('refuses bad webhook URLs without repeating them', async () => {
    for (const url of [
      'ftp://files.example.test/drop',
      'http://169.254.169.254/latest/meta-data-secret',
      'this is not a url-secret',
    ]) {
      const res = await webhook({}, { url }).expect(400);
      expect(res.body.error.message).not.toContain('secret');
    }
    await owner
      .post('/api/alert-channels')
      .send({ name: 'No URL', type: 'webhook', webhook: {} })
      .expect(400);
  });

  it('refuses bad recipient lists', async () => {
    await email([]).expect(400);
    await email(['not-an-address']).expect(400);
    await email(Array.from({ length: 21 }, (_, i) => `p${i}@example.test`)).expect(400);
    await email(['ops@example.test\r\nBcc: someone@evil.example']).expect(400);
    const ok = await email([' ops@example.test ', 'ops@example.test', 'qa@example.test']).expect(
      201,
    );
    expect(ok.body).toMatchObject({ type: 'email', format: null, host: null });
    expect(ok.body.recipients).toEqual(['ops@example.test', 'qa@example.test']);
  });

  it('keeps the webhook URL encrypted at rest', async () => {
    await webhook().expect(201);
    const result = await t.db.db.execute(sql`select url from alert_channels`);
    const stored = String((result as unknown as { rows: { url: string }[] }).rows[0]?.url);
    expect(stored).not.toContain('127.0.0.1');
    expect(stored).not.toContain(SECRET);
  });

  it('keeps the stored URL and format when an edit leaves them out', async () => {
    const id = (await webhook({}, { format: 'teams' }).expect(201)).body.id as string;
    await owner.patch(`/api/alert-channels/${id}`).send({ name: 'Renamed' }).expect(200);
    await owner
      .patch(`/api/alert-channels/${id}`)
      .send({ webhook: { url: '***' } })
      .expect(200);
    await owner.post(`/api/alert-channels/${id}/test`).expect(200, { ok: true });
    expect(rx.received.at(-1)?.path).toBe(`/${SECRET}`);

    const res = await owner
      .patch(`/api/alert-channels/${id}`)
      .send({ webhook: { url: rx.url('/other') } })
      .expect(200);
    expect(res.body).toMatchObject({ name: 'Renamed', format: 'teams' });
    await owner.post(`/api/alert-channels/${id}/test`).expect(200, { ok: true });
    expect(rx.received.at(-1)?.path).toBe('/other');
    expect(rx.received.at(-1)?.body).toHaveProperty('type', 'message');
  });

  it('Send test reports a failing endpoint as ok: false with a clean reason', async () => {
    const id = (await webhook().expect(201)).body.id as string;
    rx.answer({ status: 404 });
    const res = await owner.post(`/api/alert-channels/${id}/test`).expect(200);
    expect(res.body).toEqual({ ok: false, error: 'The server answered HTTP 404.' });
  });

  it('Send test reaches a generic webhook with a test event', async () => {
    const id = (await webhook().expect(201)).body.id as string;
    await owner.post(`/api/alert-channels/${id}/test`).expect(200, { ok: true });
    expect(rx.received.at(-1)?.body).toMatchObject({ event: 'test' });
  });

  it('Send test mails an email channel', async () => {
    const id = (await email(['ops@example.test']).expect(201)).body.id as string;
    await owner.post(`/api/alert-channels/${id}/test`).expect(200, { ok: true });
    expect(mailer.sent[0]?.to).toEqual(['ops@example.test']);
    expect(mailer.sent[0]?.subject).toContain('Runvey test message');
  });

  it('deletes a channel; another workspace never sees it', async () => {
    const id = (await webhook().expect(201)).body.id as string;
    const team = await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201);
    await owner
      .patch(`/api/alert-channels/${id}`)
      .set(WS, team.body.id)
      .send({ name: 'x' })
      .expect(404);
    await owner.delete(`/api/alert-channels/${id}`).expect(200);
    const list = await owner.get('/api/alert-channels').expect(200);
    expect(list.body.channels).toEqual([]);
  });

  it('a schedule only takes alert channels of its own workspace', async () => {
    const ownId = (await webhook().expect(201)).body.id as string;
    const team = await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201);
    const foreign = (
      await owner
        .post('/api/alert-channels')
        .set(WS, team.body.id)
        .send({ name: 'Theirs', type: 'webhook', webhook: { url: rx.url() } })
        .expect(201)
    ).body.id as string;
    const testId = (
      await owner
        .post('/api/test-cases')
        .send({ name: 'Ping', request: { method: 'GET', url: 'https://example.test/ok' } })
        .expect(201)
    ).body.id as string;
    const schedule = (channelIds: string[]) => ({
      name: 'Nightly',
      target: { kind: 'test-case', id: testId },
      cron: '0 9 * * *',
      timezone: 'Europe/London',
      notify: { channelIds },
    });
    const bad = await owner
      .post('/api/schedules')
      .send(schedule([foreign]))
      .expect(400);
    expect(bad.body.error.message).toBe('Choose alert channels from this workspace.');
    const created = await owner
      .post('/api/schedules')
      .send(schedule([ownId]))
      .expect(201);
    await owner
      .patch(`/api/schedules/${created.body.id}`)
      .send({ notify: { channelIds: [ownId, foreign] } })
      .expect(400);
  });
});

describe('alert channels without SMTP', () => {
  let t: AuthTestApp;
  let owner: Agent;
  beforeEach(async () => {
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
  });
  afterEach(() => t.db.close());

  it('says email needs an SMTP server, and refuses email channels', async () => {
    const list = await owner.get('/api/alert-channels').expect(200);
    expect(list.body).toEqual({ channels: [], emailAvailable: false });
    const res = await owner
      .post('/api/alert-channels')
      .send({ name: 'Mail', type: 'email', email: { recipients: ['ops@example.test'] } })
      .expect(400);
    expect(res.body.error.message).toBe(EMAIL_NEEDS_SMTP);
    expect(EMAIL_NEEDS_SMTP).toBe(
      'Email alerts need an SMTP server. Set RUNVEY_SMTP_HOST and RUNVEY_SMTP_FROM.',
    );
  });
});
