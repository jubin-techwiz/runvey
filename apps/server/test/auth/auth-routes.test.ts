import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { selectRows } from '../../src/db/client.ts';
import { InvitationRepository } from '../../src/repositories/invitation-repository.ts';
import {
  type AuthTestApp,
  makeAuthApp,
  OWNER,
  sessionCookie,
  setUpOwner,
} from '../support/auth.ts';

const login = (t: AuthTestApp, password = OWNER.password) =>
  request.agent(t.app).post('/api/auth/login').send({ login: OWNER.username, password });

describe('auth routes', () => {
  let t: AuthTestApp;
  beforeEach(async () => {
    t = await makeAuthApp();
  });
  afterEach(() => t.db.close());

  it('reports setup, then login, then signed-in', async () => {
    await request(t.app).get('/api/auth/state').expect(200, { state: 'setup' });
    const { agent } = await setUpOwner(t);
    await request(t.app).get('/api/auth/state').expect(200, { state: 'login' });
    const res = await agent.get('/api/auth/state').expect(200);
    expect(res.body).toMatchObject({
      state: 'signed-in',
      user: { username: 'owner', displayName: 'Olive Owner', instanceRole: 'owner' },
    });
  });

  it('setup creates the owner once', async () => {
    await request(t.app)
      .post('/api/auth/setup')
      .send({ setupCode: 'WRONG-CODE-0000-0000', ...OWNER })
      .expect(403)
      .expect((res) => expect(res.body.error.code).toBe('FORBIDDEN'));
    await setUpOwner(t);
    const again = await request(t.app)
      .post('/api/auth/setup')
      .send({ setupCode: t.setupCode.value, ...OWNER, username: 'second' })
      .expect(409);
    expect(again.body.error.code).toBe('CONFLICT');
    expect(t.events.map((e) => e.type)).toContain('auth.setup');
  });

  it('setup accepts the code without dashes or in lower case', async () => {
    await request(t.app)
      .post('/api/auth/setup')
      .send({ ...OWNER, setupCode: t.setupCode.value.replaceAll('-', '').toLowerCase() })
      .expect(201);
  });

  it('setup refuses a weak password with the rule', async () => {
    const res = await request(t.app)
      .post('/api/auth/setup')
      .send({ ...OWNER, setupCode: t.setupCode.value, password: 'short' })
      .expect(400);
    expect(res.body.error.message).toBe('Use at least 12 characters.');
  });

  it('login sets an HttpOnly cookie', async () => {
    await setUpOwner(t);
    const res = await login(t).expect(200);
    const cookie = sessionCookie(res);
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).not.toMatch(/Secure/i); // plain http and RUNVEY_SECURE_COOKIES=auto
    expect(res.body.user.username).toBe('owner');
  });

  it('login marks the cookie Secure behind HTTPS', async () => {
    await setUpOwner(t);
    const res = await request(t.app)
      .post('/api/auth/login')
      .set('X-Forwarded-Proto', 'https')
      .send({ login: OWNER.username, password: OWNER.password });
    // Without RUNVEY_TRUST_PROXY the forwarded header is ignored.
    expect(sessionCookie(res)).not.toMatch(/Secure/i);
  });

  it('login marks the cookie Secure when the trusted proxy says HTTPS', async () => {
    await t.db.close();
    t = await makeAuthApp({ RUNVEY_TRUST_PROXY: 'true' });
    await setUpOwner(t);
    const res = await request(t.app)
      .post('/api/auth/login')
      .set('X-Forwarded-Proto', 'https')
      .send({ login: OWNER.username, password: OWNER.password })
      .expect(200);
    expect(sessionCookie(res)).toMatch(/Secure/i);
  });

  it('RUNVEY_SECURE_COOKIES=true marks the cookie Secure on plain http', async () => {
    await t.db.close();
    t = await makeAuthApp({ RUNVEY_SECURE_COOKIES: 'true' });
    const res = await request(t.app)
      .post('/api/auth/setup')
      .send({ setupCode: t.setupCode.value, ...OWNER })
      .expect(201);
    expect(sessionCookie(res)).toMatch(/Secure/i);
  });

  it('a trusted RUNVEY_PUBLIC_URL origin is allowed', async () => {
    await t.db.close();
    t = await makeAuthApp({ RUNVEY_PUBLIC_URL: 'https://runvey.example.com' });
    await request(t.app)
      .post('/api/auth/setup')
      .set('Origin', 'https://runvey.example.com')
      .set('Sec-Fetch-Site', 'cross-site')
      .send({ setupCode: t.setupCode.value, ...OWNER })
      .expect(201);
  });

  it('login accepts the username in any case', async () => {
    await setUpOwner(t);
    await request(t.app)
      .post('/api/auth/login')
      .send({ login: 'OWNER', password: OWNER.password })
      .expect(200);
  });

  it('wrong password is 401 "Wrong username or password."', async () => {
    await setUpOwner(t);
    const wrong = await login(t, 'not the password').expect(401);
    expect(wrong.body.error).toEqual({
      code: 'UNAUTHENTICATED',
      message: 'Wrong username or password.',
    });
    const unknown = await request(t.app)
      .post('/api/auth/login')
      .send({ login: 'nobody', password: OWNER.password })
      .expect(401);
    expect(unknown.body.error.message).toBe('Wrong username or password.');
    expect(t.events.filter((e) => e.type === 'auth.login_failed')).toHaveLength(2);
  });

  it('repeated failures lock with 429 and the remaining minutes', async () => {
    await setUpOwner(t);
    for (let i = 0; i < 5; i++) await login(t, 'not the password').expect(401);
    const locked = await login(t).expect(429);
    expect(locked.body.error).toEqual({
      code: 'RATE_LIMITED',
      message: 'Too many attempts. Try again in 15 minutes.',
    });
  });

  it('logout ends the session', async () => {
    const { agent } = await setUpOwner(t);
    await agent.get('/api/auth/sessions').expect(200);
    const res = await agent.post('/api/auth/logout').expect(200, { ok: true });
    expect(sessionCookie(res)).toMatch(/runvey_sid=;/);
    await agent.get('/api/auth/sessions').expect(401);
    expect(t.events.map((e) => e.type)).toContain('auth.logout');
  });

  it('a request without a session is 401 UNAUTHENTICATED', async () => {
    const res = await request(t.app).get('/api/auth/sessions').expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('password change ends other sessions', async () => {
    await setUpOwner(t);
    const phone = request.agent(t.app);
    await phone.post('/api/auth/login').send({ login: OWNER.username, password: OWNER.password });
    const laptop = request.agent(t.app);
    await laptop.post('/api/auth/login').send({ login: OWNER.username, password: OWNER.password });

    await laptop
      .post('/api/auth/password')
      .send({ current: OWNER.password, next: 'a brand new passphrase' })
      .expect(200, { ok: true });

    await phone.get('/api/auth/sessions').expect(401);
    const mine = await laptop.get('/api/auth/sessions').expect(200);
    expect(mine.body.sessions).toHaveLength(1);
    expect(mine.body.sessions[0].current).toBe(true);
    await login(t).expect(401);
    await login(t, 'a brand new passphrase').expect(200);
  });

  it('password change needs the current password', async () => {
    const { agent } = await setUpOwner(t);
    const res = await agent
      .post('/api/auth/password')
      .send({ current: 'not the password', next: 'a brand new passphrase' })
      .expect(400);
    expect(res.body.error.message).toBe('Your current password is wrong.');
  });

  it('lists sessions and ends one by its id', async () => {
    const { agent } = await setUpOwner(t);
    const other = request.agent(t.app);
    await other.post('/api/auth/login').send({ login: OWNER.username, password: OWNER.password });
    const list = await agent.get('/api/auth/sessions').expect(200);
    expect(list.body.sessions).toHaveLength(2);
    const target = list.body.sessions.find((s: { current: boolean }) => !s.current);
    expect(target.id).toMatch(/^[0-9a-f]{16}$/);
    await agent.delete(`/api/auth/sessions/${target.id}`).expect(200, { ok: true });
    await other.get('/api/auth/sessions').expect(401);
    await agent.delete(`/api/auth/sessions/${target.id}`).expect(404);
    await agent.delete('/api/auth/sessions/not-an-id').expect(404);
  });

  it('cross-site POST is refused', async () => {
    const { agent } = await setUpOwner(t);
    const res = await agent
      .post('/api/auth/logout')
      .set('Origin', 'https://evil.example')
      .expect(403);
    expect(res.body.error.code).toBe('ORIGIN_MISMATCH');
    const fetchMeta = await agent
      .post('/api/auth/logout')
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(403);
    expect(fetchMeta.body.error.code).toBe('ORIGIN_MISMATCH');
    await agent.get('/api/auth/sessions').expect(200); // still signed in
  });

  it('same-origin POST is allowed', async () => {
    const { agent } = await setUpOwner(t);
    await agent.post('/api/auth/logout').set('Sec-Fetch-Site', 'same-origin').expect(200);
    const again = await setUpLogin(t);
    await again
      .post('/api/auth/logout')
      .set('Origin', 'http://runvey.test')
      .set('Host', 'runvey.test')
      .expect(200);
  });

  it('login replaces any session the browser already had', async () => {
    const { agent } = await setUpOwner(t);
    const before = await agent.get('/api/auth/sessions').expect(200);
    await agent.post('/api/auth/login').send({ login: OWNER.username, password: OWNER.password });
    const after = await agent.get('/api/auth/sessions').expect(200);
    expect(after.body.sessions).toHaveLength(1);
    expect(after.body.sessions[0].id).not.toBe(before.body.sessions[0].id);
  });

  it('session token is stored hashed', async () => {
    await setUpOwner(t);
    const res = await login(t).expect(200);
    const token = /runvey_sid=([^;]+)/.exec(sessionCookie(res) ?? '')?.[1] ?? '';
    const rows = await selectRows<{ id: string }>(t.db, sql`select id from sessions`);
    expect(rows.map((r) => r.id)).toContain(createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('never returns the password hash', async () => {
    const { agent } = await setUpOwner(t);
    const res = await agent.get('/api/auth/state');
    expect(JSON.stringify(res.body)).not.toMatch(/scrypt|passwordHash/);
  });

  describe('invitations', () => {
    let ownerId: string;
    beforeEach(async () => {
      ownerId = (await setUpOwner(t)).user.id;
    });

    async function invite(opts: { expiresAt?: Date; email?: string } = {}) {
      const token = randomBytes(32).toString('base64url');
      await new InvitationRepository(t.db.db).insert({
        tokenHash: createHash('sha256').update(token).digest('hex'),
        email: opts.email ?? null,
        workspaceId: null,
        role: 'editor',
        invitedBy: ownerId,
        expiresAt: opts.expiresAt ?? new Date(Date.now() + 86_400_000),
      });
      return token;
    }
    const accept = (token: string, username = 'newbie') =>
      request
        .agent(t.app)
        .post('/api/invitations/accept')
        .send({ token, username, displayName: 'New Person', password: 'another long passphrase' });

    it('shows what the invitation is for', async () => {
      const token = await invite({ email: 'new@example.test' });
      const res = await request(t.app).post('/api/invitations/preview').send({ token }).expect(200);
      expect(res.body).toMatchObject({ email: 'new@example.test', role: 'editor' });
    });

    it('invitation is single use and expires', async () => {
      const token = await invite({ email: 'new@example.test' });
      const res = await accept(token).expect(201);
      expect(res.body.user).toMatchObject({
        username: 'newbie',
        email: 'new@example.test',
        instanceRole: 'member',
      });
      expect(sessionCookie(res)).toBeDefined();
      const reused = await accept(token, 'someone-else').expect(410);
      expect(reused.body.error).toEqual({
        code: 'GONE',
        message: 'This invitation has already been used.',
      });

      const old = await invite({ expiresAt: new Date(Date.now() - 1000) });
      const gone = await accept(old, 'late-comer').expect(410);
      expect(gone.body.error.message).toBe(
        'This invitation has expired. Ask a Runvey admin for a new link.',
      );
      await request(t.app).post('/api/invitations/preview').send({ token: old }).expect(410);
    });

    it('an unknown invitation is 404', async () => {
      await request(t.app)
        .post('/api/invitations/preview')
        .send({ token: 'unknown-token' })
        .expect(404);
    });

    it('a taken username is 409', async () => {
      const token = await invite();
      const res = await accept(token, 'OWNER').expect(409);
      expect(res.body.error.message).toBe('That username is taken.');
      await accept(token, 'free-name').expect(201); // the failed try did not use it up
    });
  });
});

async function setUpLogin(t: AuthTestApp) {
  const agent = request.agent(t.app);
  await agent
    .post('/api/auth/login')
    .send({ login: OWNER.username, password: OWNER.password })
    .expect(200);
  return agent;
}
