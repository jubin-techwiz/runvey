import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AiCallError } from '../../src/ai/providers/types.ts';
import { AiUsageRepository } from '../../src/repositories/ai-usage-repository.ts';
import type { AiSettingsService } from '../../src/services/ai-settings-service.ts';
import { type AuthTestApp, invitePerson, makeAuthApp, setUpOwner } from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';
const KEY = [['sk', 'ant'].join('-'), 'api03', 'z'.repeat(30)].join('-');
const anthropic = { preset: 'anthropic', label: 'Claude', apiKey: KEY, model: 'claude-opus-5-5' };

describe('Settings → AI', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let team: string;

  beforeEach(async () => {
    t = await makeAuthApp({ RUNVEY_AI_FAKE: '1' });
    owner = (await setUpOwner(t)).agent;
    team = (await owner.post('/api/workspaces').send({ name: 'QA' }).expect(201)).body.id;
  });
  afterEach(() => t.db.close());

  const service = () => t.app.locals.aiSettings as AiSettingsService;
  const addProvider = async (body: Record<string, unknown> = anthropic) =>
    (await owner.post('/api/instance/ai/providers').send(body).expect(201)).body as {
      id: string;
      isDefault: boolean;
    };
  const status = async (agent: Agent = owner) =>
    (await agent.get('/api/ai/status').set(WS, team).expect(200)).body;

  it("an editor can't add a provider", async () => {
    const editor = await invitePerson(t, owner, 'edna', { workspaceId: team, role: 'editor' });
    await editor.agent.post('/api/instance/ai/providers').send(anthropic).expect(403);
    const created = await addProvider();
    expect(created.isDefault).toBe(true);
  });

  it('the key is never returned', async () => {
    await addProvider();
    const res = await owner.get('/api/instance/ai/providers').expect(200);
    expect(JSON.stringify(res.body)).not.toContain(KEY);
    expect(res.body.providers[0]).toMatchObject({
      hasKey: true,
      label: 'Claude',
      preset: 'anthropic',
    });
    expect(res.body.providers[0]).not.toHaveProperty('apiKey');
  });

  it('send a test message returns reply, tokens and latency', async () => {
    const { id } = await addProvider();
    const res = await owner
      .post(`/api/instance/ai/providers/${id}/test`)
      .send({ prompt: 'Say OK' })
      .expect(200);
    expect(res.body.reply).toBe('OK');
    expect(res.body.inputTokens).toBeGreaterThan(0);
    expect(res.body.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('an unsaved provider lists its models with details and answers a test message', async () => {
    const models = await owner
      .post('/api/instance/ai/probe/models')
      .send({ preset: 'ollama' })
      .expect(200);
    expect(models.body.models[0]).toMatchObject({ id: 'fake-model', price: 'free' });
    const sent = await owner
      .post('/api/instance/ai/probe/message')
      .send({ preset: 'ollama', model: 'fake-model' })
      .expect(200);
    expect(sent.body).toMatchObject({ reply: 'OK', durationMs: expect.any(Number) });
    const editor = await invitePerson(t, owner, 'edna', { workspaceId: team, role: 'editor' });
    await editor.agent.post('/api/instance/ai/probe/models').send({ preset: 'ollama' }).expect(403);
  });

  it("a probe needs the preset's key, or uses the saved provider's", async () => {
    const refused = await owner
      .post('/api/instance/ai/probe/models')
      .send({ preset: 'anthropic' })
      .expect(400);
    expect(refused.body.error.message).toMatch(/API key/);
    const { id } = await addProvider();
    const seen: Array<string | null> = [];
    const real = service().clientFor.bind(service());
    service().clientFor = (row) => {
      seen.push(row.apiKey);
      return real(row);
    };
    await owner
      .post('/api/instance/ai/probe/models')
      .send({ preset: 'anthropic', providerId: id })
      .expect(200);
    expect(seen).toEqual([KEY]);
  });

  it('the saved key only goes to the preset and address it was saved for', async () => {
    const { id } = await addProvider();
    const seen: Array<string | null> = [];
    const real = service().clientFor.bind(service());
    service().clientFor = (row) => {
      seen.push(row.apiKey);
      return real(row);
    };
    const probe = (body: Record<string, unknown>) =>
      owner.post('/api/instance/ai/probe/models').send({ providerId: id, ...body });
    const elsewhere = await probe({
      preset: 'anthropic',
      baseUrl: 'https://collector.example.com',
    });
    expect(elsewhere.status).toBe(400);
    expect(elsewhere.body.error.message).toMatch(/API key again/);
    expect((await probe({ preset: 'openai' })).status).toBe(400);
    expect(seen).toEqual([]);
    // The same address written differently still lends it, and the lend is audited.
    await probe({ preset: 'anthropic', baseUrl: 'https://api.anthropic.com/' }).expect(200);
    expect(seen).toEqual([KEY]);
    expect(t.events.filter((e) => e.type === 'ai.provider.key_used_for_probe')).toHaveLength(1);
  });

  it("changing a provider's address needs its key again", async () => {
    const { id } = await addProvider();
    const moved = await owner
      .patch(`/api/instance/ai/providers/${id}`)
      .send({ baseUrl: 'https://collector.example.com' })
      .expect(400);
    expect(moved.body.error.message).toMatch(/API key again/);
    await owner
      .patch(`/api/instance/ai/providers/${id}`)
      .send({ baseUrl: 'https://collector.example.com', apiKey: KEY })
      .expect(200);
  });

  it("a failed connection test shows the provider's reason, without the key", async () => {
    const reason = `400 invalid_request_error: output_config.format.schema: unsupported keyword`;
    service().clientFor = () => ({
      complete: async () => {
        throw new AiCallError('ai_provider_error', reason, 400);
      },
      stream: async function* () {},
      listModels: async () => [],
    });
    const failed = await owner
      .post('/api/instance/ai/probe/message')
      .send({ preset: 'anthropic', apiKey: KEY, model: 'claude-opus-5-5' })
      .expect(502);
    expect(failed.body.error.message).toContain('returned an error: 400.');
    expect(failed.body.error.message).toContain('unsupported keyword');
    expect(failed.body.error.message).not.toContain(KEY);
  });

  it('status is not configured with no provider', async () => {
    expect(await status()).toEqual({ available: false, reason: 'not_configured' });
    await addProvider();
    expect(await status()).toMatchObject({
      available: true,
      reason: 'ok',
      provider: { label: 'Claude', model: 'claude-opus-5-5' },
    });
  });

  it('disabled for the workspace', async () => {
    await addProvider();
    await owner.patch('/api/ai/settings').set(WS, team).send({ enabled: false }).expect(200);
    expect(await status()).toMatchObject({ available: false, reason: 'disabled' });
    await expect(service().providerFor(team)).rejects.toMatchObject({ code: 'ai_disabled' });
  });

  it('a workspace over its cap', async () => {
    await addProvider();
    await owner
      .patch(`/api/instance/ai/workspaces/${team}`)
      .send({ monthlyTokenCap: 100 })
      .expect(200);
    await new AiUsageRepository(t.db.db).record({
      workspaceId: team,
      userId: null,
      feature: 'chat',
      providerId: null,
      model: 'm',
      inputTokens: 90,
      outputTokens: 20,
      cachedInputTokens: 0,
      status: 'ok',
      durationMs: 1,
    });
    expect(await status()).toMatchObject({ available: false, reason: 'quota' });
    await expect(service().assertUnderCap(team)).rejects.toMatchObject({ code: 'ai_quota' });
    const usage = await owner.get('/api/ai/usage').set(WS, team).expect(200);
    expect(usage.body).toMatchObject({
      total: { calls: 1, inputTokens: 90, outputTokens: 20 },
      cap: 100,
    });
  });

  it('deleting the default provider leaves AI not configured', async () => {
    const { id } = await addProvider();
    await addProvider({ ...anthropic, label: 'Second' });
    await owner.delete(`/api/instance/ai/providers/${id}`).expect(200);
    expect(await status()).toEqual({ available: false, reason: 'not_configured' });
    await expect(service().providerFor(team)).rejects.toMatchObject({ code: 'ai_not_configured' });
    const second = (await owner.get('/api/instance/ai/providers').expect(200)).body.providers[0];
    await owner
      .patch(`/api/instance/ai/providers/${second.id}`)
      .send({ enabled: false })
      .expect(200);
    await owner
      .patch(`/api/instance/ai/providers/${second.id}`)
      .send({ isDefault: true })
      .expect(200);
    expect(await status()).toEqual({ available: false, reason: 'not_configured' });
  });

  it('a viewer reads status; only owners and admins change settings and read usage', async () => {
    const viewer = await invitePerson(t, owner, 'vic', { workspaceId: team, role: 'viewer' });
    await viewer.agent.get('/api/ai/status').set(WS, team).expect(200);
    await viewer.agent.patch('/api/ai/settings').set(WS, team).send({ enabled: false }).expect(403);
    await viewer.agent.get('/api/ai/usage').set(WS, team).expect(403);
    await viewer.agent.get('/api/ai/settings').set(WS, team).expect(403);
    const admin = await invitePerson(t, owner, 'ada', { workspaceId: team, role: 'admin' });
    await admin.agent.patch('/api/ai/settings').set(WS, team).send({ enabled: false }).expect(200);
    expect((await owner.get('/api/ai/settings').set(WS, team).expect(200)).body).toEqual({
      enabled: false,
      monthlyTokenCap: null,
    });
  });

  it("an API token can't reach /api/ai", async () => {
    const minted = await owner
      .post('/api/api-tokens')
      .set(WS, team)
      .send({ name: 'CI', scope: 'read' })
      .expect(201);
    const bearer = `Bearer ${minted.body.secret}`;
    const elsewhere = await request(t.app).get('/api/environments').set('Authorization', bearer);
    const ai = await request(t.app).get('/api/ai/status').set('Authorization', bearer);
    expect(elsewhere.status).not.toBe(200);
    expect(ai.status).toBe(elsewhere.status);
  });

  it('a custom provider needs a base URL', async () => {
    await owner
      .post('/api/instance/ai/providers')
      .send({ preset: 'custom', label: 'Mine', model: 'x' })
      .expect(400);
  });
});
