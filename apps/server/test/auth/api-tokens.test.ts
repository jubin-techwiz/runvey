import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Router } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { requireScope } from '../../src/auth/api-tokens.ts';
import { requireWorkspace } from '../../src/context/request-context.ts';
import { type AuthTestApp, invitePerson, makeAuthApp, setUpOwner } from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';
const DAY = 86_400_000;

// Stand-ins for the CI API (Task 8): one read route and one run route under /ci.
const extend = (api: Router) => {
  api.get('/ci/whoami', requireScope('read'), (_req, res) => {
    res.json({ token: res.locals.token ?? null, workspaceId: requireWorkspace().workspaceId });
  });
  api.post('/ci/start', requireScope('run'), (_req, res) => {
    res.json({ ok: true });
  });
};
const levels = { 'GET /ci/whoami': 'read', 'POST /ci/start': 'write' } as const;

describe('API tokens', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let now: Date;

  beforeEach(async () => {
    now = new Date('2026-12-31T09:00:00Z');
    t = await makeAuthApp({}, extend, levels, { clock: () => now });
    owner = (await setUpOwner(t)).agent;
  });
  afterEach(() => t.db.close());

  const create = (body: Record<string, unknown> = {}, agent: Agent = owner, ws?: string) => {
    const req = agent.post('/api/api-tokens');
    return (ws ? req.set(WS, ws) : req).send({ name: 'CI pipeline', scope: 'run', ...body });
  };
  const mint = async (body: Record<string, unknown> = {}, ws?: string) =>
    (await create(body, owner, ws).expect(201)).body as {
      token: { id: string; prefix: string; expiresAt: string | null; lastUsedAt: string | null };
      secret: string;
    };
  const bare = () => request(t.app);
  const whoami = (authorization: string) =>
    bare().get('/api/ci/whoami').set('Authorization', authorization);
  const list = async () =>
    (await owner.get('/api/api-tokens').expect(200)).body.tokens as Array<Record<string, unknown>>;

  it('shows a new secret once, in the rv_pat_ form', async () => {
    const res = await create().expect(201);
    expect(res.body.secret).toMatch(/^rv_pat_[A-Za-z0-9_-]{43}$/);
    expect(res.body.token).toMatchObject({
      name: 'CI pipeline',
      scope: 'run',
      prefix: res.body.secret.slice(0, 12),
      allowProduction: false,
      expired: false,
      lastUsedAt: null,
      createdBy: 'Olive Owner',
    });
    const listed = await list();
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(res.body.secret);
  });

  it('stores only the SHA-256 and the prefix', async () => {
    const { secret } = await mint();
    const result = await t.db.db.execute(sql`select * from api_tokens`);
    const [row] = (result as unknown as { rows: Record<string, unknown>[] }).rows;
    expect(row?.hash).toBe(createHash('sha256').update(secret).digest('hex'));
    expect(row?.prefix).toBe(secret.slice(0, 12));
    expect(JSON.stringify(row)).not.toContain(secret);
  });

  it('expires in 90 days unless "never" is asked for', async () => {
    const plain = await mint();
    expect(plain.token.expiresAt).toBe(new Date(now.getTime() + 90 * DAY).toISOString());
    const never = await mint({ expiresInDays: null });
    expect(never.token.expiresAt).toBeNull();
    await create({ expiresInDays: 7 }).expect(400);
  });

  it('accepts the right token and refuses anything else without repeating it', async () => {
    const { token, secret } = await mint();
    const ok = await whoami(`Bearer ${secret}`).expect(200);
    expect(ok.body.token).toMatchObject({ id: token.id, name: 'CI pipeline', scope: 'run' });
    const last = secret.at(-1) === 'A' ? 'B' : 'A';
    const junk = [
      `${secret.slice(0, -1)}${last}`,
      `${['rv', 'xyz'].join('_')}_${secret.slice(7)}`,
      secret.slice(0, -1),
      `${secret}A`,
      '',
      '   ',
      `${['rv', 'pat'].join('_')}_' OR 1=1 --`,
    ];
    for (const presented of junk) {
      const res = await whoami(`Bearer ${presented}`).expect(401);
      expect(res.body.error.code).toBe('INVALID_TOKEN');
      expect(res.headers['www-authenticate']).toMatch(/^Bearer /);
      if (presented.trim()) expect(JSON.stringify(res.body)).not.toContain(presented.trim());
    }
  });

  it('writes last_used_at at most once a minute', async () => {
    const { secret } = await mint();
    await whoami(`Bearer ${secret}`).expect(200);
    const first = (await list())[0]?.lastUsedAt;
    expect(first).toBe(now.toISOString());
    const firstAt = now;
    now = new Date(firstAt.getTime() + 30_000);
    await whoami(`Bearer ${secret}`).expect(200);
    expect((await list())[0]?.lastUsedAt).toBe(first);
    now = new Date(firstAt.getTime() + 61_000);
    await whoami(`Bearer ${secret}`).expect(200);
    expect((await list())[0]?.lastUsedAt).toBe(now.toISOString());
  });

  it('refuses an expired or revoked token on the very next request', async () => {
    const short = await mint({ expiresInDays: 30 });
    await whoami(`Bearer ${short.secret}`).expect(200);
    now = new Date(now.getTime() + 30 * DAY + 1000);
    await whoami(`Bearer ${short.secret}`).expect(401);
    expect((await list()).find((x) => x.id === short.token.id)?.expired).toBe(true);

    const other = await mint({ expiresInDays: null });
    await whoami(`Bearer ${other.secret}`).expect(200);
    await owner.delete(`/api/api-tokens/${other.token.id}`).expect(200);
    await whoami(`Bearer ${other.secret}`).expect(401);
  });

  it('a read token can read but not run; a run token can do both', async () => {
    const reader = await mint({ scope: 'read' });
    await whoami(`Bearer ${reader.secret}`).expect(200);
    const res = await bare()
      .post('/api/ci/start')
      .set('Authorization', `Bearer ${reader.secret}`)
      .expect(403);
    expect(res.body.error.code).toBe('INSUFFICIENT_SCOPE');
    expect(res.body.error.message).toMatch(/run/);
    const runner = await mint();
    await bare().post('/api/ci/start').set('Authorization', `Bearer ${runner.secret}`).expect(200);
  });

  it('reads the Bearer scheme in any case; another scheme falls through to the session', async () => {
    const { secret } = await mint();
    await whoami(`bearer ${secret}`).expect(200);
    await whoami(`BEARER ${secret}`).expect(200);
    const res = await whoami('Basic b3duZXI6cGFzcw==').expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    const session = await owner.get('/api/ci/whoami').set('Authorization', 'Basic abc').expect(200);
    expect(session.body.token).toBeNull();
  });

  it('is never accepted outside /api/ci', async () => {
    const { secret } = await mint();
    await bare().get('/api/environments').set('Authorization', `Bearer ${secret}`).expect(401);
    await bare().get('/api/api-tokens').set('Authorization', `Bearer ${secret}`).expect(401);
  });

  it('holds back an address after 20 invalid tokens, never a valid one', async () => {
    const { secret } = await mint();
    const wrong = `${['rv', 'pat'].join('_')}_${'q'.repeat(43)}`;
    for (let i = 0; i < 20; i++) await whoami(`Bearer ${wrong}`).expect(401);
    const held = await whoami(`Bearer ${wrong}`).expect(429);
    expect(Number(held.headers['retry-after'])).toBeGreaterThan(0);
    await whoami(`Bearer ${secret}`).expect(200);
  });

  it('allows at most 50 tokens, and only admins create them', async () => {
    for (let i = 0; i < 50; i++) await create({ name: `t${i}` }).expect(201);
    await create({ name: 'one too many' }).expect(400);

    const team = (await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201)).body;
    const editor = await invitePerson(t, owner, 'eddie', { workspaceId: team.id, role: 'editor' });
    await create({}, editor.agent, team.id).expect(403);
    await editor.agent.get('/api/api-tokens').set(WS, team.id).expect(200);
  });

  it('stops working when its workspace is archived (Review Focus 5)', async () => {
    const team = (await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201)).body;
    const { secret } = await mint({}, team.id);
    const ok = await whoami(`Bearer ${secret}`).expect(200);
    expect(ok.body.workspaceId).toBe(team.id);
    await owner.post(`/api/workspaces/${team.id}/archive`).expect(200);
    await whoami(`Bearer ${secret}`).expect(401);
  });
});
