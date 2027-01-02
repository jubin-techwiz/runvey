import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeProvider } from '../../src/ai/providers/fake.ts';
import { AiUsageRepository } from '../../src/repositories/ai-usage-repository.ts';
import type { AiSettingsService } from '../../src/services/ai-settings-service.ts';
import { startWebApp } from '../fixtures/web-app.ts';
import {
  type AuthTestApp,
  invitePerson,
  makeAuthApp,
  OWNER,
  sessionCookie,
} from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';
let t: AuthTestApp | undefined;
let owner: Agent;
let cookie = '';
let team = '';
afterEach(async () => {
  await t?.db.close();
  t = undefined;
});

async function setUp() {
  const app = await makeAuthApp({ RUNVEY_AI_FAKE: '1' });
  t = app;
  owner = request.agent(app.app);
  const res = await owner
    .post('/api/auth/setup')
    .send({ setupCode: app.setupCode.value, ...OWNER })
    .expect(201);
  cookie = sessionCookie(res)?.split(';')[0] ?? '';
  team = (await owner.post('/api/workspaces').send({ name: 'QA' }).expect(201)).body.id;
  await owner
    .post('/api/instance/ai/providers')
    .send({
      preset: 'anthropic',
      label: 'Claude',
      apiKey: 'k'.repeat(30),
      model: 'claude-opus-5-5',
    })
    .expect(201);
  return app;
}
const fake = () => t?.app.locals.aiFake as FakeProvider;
const events = (text: string) =>
  text
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const event = /^event: (\w+)/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      return { event, data: data ? JSON.parse(data) : undefined };
    });
const chat = (body: Record<string, unknown>, agent: Agent = owner) =>
  agent.post('/api/ai/chat').set(WS, team).send(body).buffer(true);

describe('AI chat', () => {
  it('streams deltas then done', async () => {
    await setUp();
    fake().script('chat', 'Runs fail when an assertion does.');
    const res = await chat({ message: 'Why do runs fail?' }).expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
    const evs = events(res.text);
    expect(
      evs
        .filter((e) => e.event === 'delta')
        .map((e) => e.data.text)
        .join(''),
    ).toBe('Runs fail when an assertion does.');
    const done = evs.at(-1);
    expect(done?.event).toBe('done');
    const convo = await owner
      .get(`/api/ai/conversations/${done?.data.conversationId}`)
      .set(WS, team)
      .expect(200);
    expect(convo.body.title).toBe('Why do runs fail?');
    expect(convo.body.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
    const list = await owner.get('/api/ai/conversations').set(WS, team).expect(200);
    expect(list.body.conversations).toHaveLength(1);
    fake().script('chat', 'Yes.');
    await chat({ conversationId: done?.data.conversationId, message: 'Really?' }).expect(200);
    expect(fake().lastInput?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('a cut stream ends with an error event and keeps a partial message', async () => {
    await setUp();
    fake().script('chat', { cutAfter: 5, text: 'Hello world' });
    const evs = events((await chat({ message: 'Hi' }).expect(200)).text);
    expect(evs.map((e) => e.event)).toEqual(['delta', 'error']);
    expect(evs[1]?.data).toEqual({
      code: 'ai_provider_error',
      message: 'The AI provider returned an error: 502.',
    });
    const [c] = (await owner.get('/api/ai/conversations').set(WS, team).expect(200)).body
      .conversations;
    const convo = await owner.get(`/api/ai/conversations/${c.id}`).set(WS, team).expect(200);
    expect(convo.body.messages[1]).toMatchObject({
      role: 'assistant',
      content: 'Hello',
      partial: true,
    });
  });

  it('without a subject the prompt has no page context', async () => {
    await setUp();
    await chat({ message: 'Hi there' }).expect(200);
    expect(fake().lastInput?.messages).toEqual([{ role: 'user', content: 'Hi there' }]);
    expect(fake().lastInput?.feature).toBe('chat');
    expect(fake().lastInput?.effort).toBe('low');
  });

  it('"Don\'t use this page" holds for the rest of the conversation', async () => {
    await setUp();
    const test = await owner
      .post('/api/test-cases')
      .set(WS, team)
      .send({ name: 'Pets', request: { method: 'GET', url: 'https://example.com/pets' } })
      .expect(201);
    const subject = { kind: 'test', id: test.body.id };
    const first = events((await chat({ message: 'What is this?', subject }).expect(200)).text);
    expect(JSON.stringify(fake().lastInput)).toContain('<page>');
    const conversationId = first.at(-1)?.data.conversationId;
    await chat({ conversationId, subject: null, message: 'And in general?' }).expect(200);
    expect(JSON.stringify(fake().lastInput)).not.toContain('<page>');
    // Leaving the field out keeps the conversation's page.
    await chat({ conversationId, message: 'Back to it.' }).expect(200);
    expect(JSON.stringify(fake().lastInput)).toContain('<page>');
  });

  it('a planted secret in the run never reaches the provider', async () => {
    await setUp();
    const web = await startWebApp();
    try {
      const PLANTED = ['Zq', 'Planted', '9911'].join('-');
      const test = await owner
        .post('/api/test-cases')
        .set(WS, team)
        .send({
          name: 'Login',
          request: { method: 'GET', url: `${web.url}/login?code=${PLANTED}` },
        })
        .expect(201);
      const runId = (
        await owner
          .post('/api/runs')
          .set(WS, team)
          .send({ target: { kind: 'test-case', id: test.body.id } })
          .expect(202)
      ).body.runId;
      for (let i = 0; i < 200; i++) {
        const r = await owner.get(`/api/runs/${runId}`).set(WS, team);
        if (r.body.status !== 'queued' && r.body.status !== 'running') break;
        await new Promise((ok) => setTimeout(ok, 25));
      }
      // Declared secret after the run: the stored run still holds it.
      await owner
        .post('/api/environments')
        .set(WS, team)
        .send({ name: 'Prod', variables: [{ name: 'code', value: PLANTED, secret: true }] })
        .expect(201);
      await chat({ message: 'What did it call?', subject: { kind: 'run', id: runId } }).expect(200);
      const sent = JSON.stringify(fake().lastInput);
      expect(sent).toContain('<page>');
      expect(sent).toContain('/login');
      expect(sent).not.toContain(PLANTED);
    } finally {
      await web.close();
    }
  }, 30_000);

  it("another user's conversation is 404", async () => {
    const app = await setUp();
    const evs = events((await chat({ message: 'Mine' }).expect(200)).text);
    const id = evs.at(-1)?.data.conversationId;
    const other = await invitePerson(app, owner, 'otto', { workspaceId: team, role: 'editor' });
    await other.agent.get(`/api/ai/conversations/${id}`).set(WS, team).expect(404);
    await other.agent.delete(`/api/ai/conversations/${id}`).set(WS, team).expect(404);
    expect(
      (await other.agent.get('/api/ai/conversations').set(WS, team).expect(200)).body.conversations,
    ).toEqual([]);
    await owner.delete('/api/ai/conversations').set(WS, team).expect(200);
    expect(
      (await owner.get('/api/ai/conversations').set(WS, team).expect(200)).body.conversations,
    ).toEqual([]);
  });

  it('closing the connection aborts the provider call', async () => {
    const app = await setUp();
    fake().script('chat', { hang: true });
    const server = http.createServer(app.app);
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    try {
      const { port } = server.address() as AddressInfo;
      const req = http.request({
        host: '127.0.0.1',
        port,
        path: '/api/ai/chat',
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie, [WS]: team },
      });
      await new Promise<void>((ok, fail) => {
        req.on('response', (res) => {
          res.once('data', () => {
            req.destroy();
            ok();
          });
        });
        req.on('error', fail);
        req.end(JSON.stringify({ message: 'Wait for it' }));
      });
      for (let i = 0; i < 100 && !fake().aborted; i++)
        await new Promise((ok) => setTimeout(ok, 20));
      expect(fake().aborted).toBe(true);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((ok) => server.close(() => ok()));
    }
  });

  it('usage older than 13 months is removed, newer kept', async () => {
    const app = await setUp();
    const usage = new AiUsageRepository(app.db.db);
    const row = (createdAt: Date) => ({
      workspaceId: team,
      userId: null,
      feature: 'chat' as const,
      providerId: null,
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
      cachedInputTokens: 0,
      status: 'ok',
      durationMs: 1,
      createdAt,
    });
    await usage.record(row(new Date('2025-11-30T00:00:00Z')));
    await usage.record(row(new Date('2025-12-05T00:00:00Z')));
    const settings = app.app.locals.aiSettings as AiSettingsService;
    expect(await settings.pruneUsage(new Date('2027-01-02T00:00:00Z'))).toBe(1);
    expect((await usage.monthTotals(team, new Date('2025-12-01T00:00:00Z'))).total.calls).toBe(1);
  });
});
