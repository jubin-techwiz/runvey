import { buildOpenApiDocument } from '@runvey/contracts';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { levelFor, listRoutes, ROUTE_LEVELS, roleAllows } from '../src/auth/permissions.ts';
import { type AuthTestApp, invitePerson, makeAuthApp, setUpOwner } from './support/auth.ts';
import { testEnv } from './support/env.ts';
import { testKeyring } from './support/keyring.ts';
import { noDb } from './support/no-db.ts';

describe('route permission table', () => {
  it('role matrix', () => {
    expect(roleAllows('viewer', 'read')).toBe(true);
    expect(roleAllows('viewer', 'write')).toBe(false);
    expect(roleAllows('editor', 'write')).toBe(true);
    expect(roleAllows('editor', 'manage')).toBe(false);
    expect(roleAllows('admin', 'manage')).toBe(true);
    expect(roleAllows('owner', 'manage')).toBe(true);
    // Workspace roles never grant instance administration; that needs an instance role.
    for (const role of ['owner', 'admin', 'editor', 'viewer'] as const) {
      expect(roleAllows(role, 'instance')).toBe(false);
    }
  });

  it('matches parameters and picks the listed level', () => {
    expect(levelFor('GET', '/health')?.level).toBe('public');
    expect(levelFor('HEAD', '/health')?.level).toBe('public');
    expect(levelFor('GET', '/workspaces/abc/members')?.level).toBe('read');
    expect(levelFor('DELETE', '/workspaces/abc/members/u1')?.level).toBe('manage');
    expect(levelFor('GET', '/workspaces/abc/members/')?.level).toBe('read');
    expect(levelFor('POST', '/workspaces')?.level).toBe('instance');
    expect(levelFor('GET', '/not-a-route')).toBeUndefined();
    expect(levelFor('GET', '/secret', { 'GET /secret': 'write' })?.level).toBe('write');
  });

  it('every api route is listed', () => {
    const app = createApp(testEnv, { db: noDb, keyring: testKeyring });
    const routes = listRoutes(app.locals.apiRouter);
    expect(routes.length).toBeGreaterThan(10);
    const unlisted = routes
      .map((r) => `${r.method} ${r.path}`)
      .filter((key) => !(key in ROUTE_LEVELS));
    expect(unlisted, 'Add these routes to ROUTE_LEVELS in auth/permissions.ts').toEqual([]);
  });

  it('every listed level is a route', () => {
    const app = createApp(testEnv, { db: noDb, keyring: testKeyring });
    const registered = new Set(
      listRoutes(app.locals.apiRouter).map((r) => `${r.method} ${r.path}`),
    );
    expect(Object.keys(ROUTE_LEVELS).filter((key) => !registered.has(key))).toEqual([]);
  });
});

describe('openapi', () => {
  it('every listed route is in the OpenAPI document', () => {
    const doc = buildOpenApiDocument({ version: 'test' });
    const missing = Object.keys(ROUTE_LEVELS).filter((key) => {
      const [method = '', path = ''] = key.split(' ');
      if (path === '/openapi.json') return false; // the document itself
      const documented = `/api${path.replace(/:([A-Za-z]+)/g, '{$1}')}`;
      const item = doc.paths?.[documented] as Record<string, unknown> | undefined;
      return !item?.[method.toLowerCase()];
    });
    expect(missing, 'Add these routes to the OpenAPI paths in packages/contracts').toEqual([]);
  });
});

describe('unlisted routes', () => {
  let t: AuthTestApp | undefined;
  afterEach(() => t?.db.close());

  it('unlisted route needs instance admin', async () => {
    t = await makeAuthApp({}, (api) => {
      api.get('/secret', (_req, res) => {
        res.json({ ok: true });
      });
    });
    await request(t.app).get('/api/secret').expect(401);
    const { agent: owner } = await setUpOwner(t);
    const member = await invitePerson(t, owner, 'member-one');
    const refused = await member.agent.get('/api/secret').expect(403);
    expect(refused.body.error.code).toBe('FORBIDDEN');
    await owner.get('/api/secret').expect(200, { ok: true });
  });

  // Express matches paths case-insensitively by default; the permission check must never be
  // skipped because a path's case differs from the table's.
  it('no route is reachable by changing the case of its path', async () => {
    t = await makeAuthApp();
    const { agent: owner } = await setUpOwner(t);
    const member = await invitePerson(t, owner, 'member-two');
    const variants = (path: string) => [
      path.toUpperCase(),
      path.replace(/\/([a-z])/g, (_m, c: string) => `/${c.toUpperCase()}`),
    ];
    const reached: string[] = [];
    for (const [key, level] of Object.entries(ROUTE_LEVELS)) {
      if (level === 'public') continue;
      const [method = '', pattern = ''] = key.split(' ');
      const path = pattern.replace(/:[A-Za-z]+/g, 'x');
      for (const variant of variants(path)) {
        const call = (agent: ReturnType<typeof request.agent> | ReturnType<typeof request>) =>
          (agent as ReturnType<typeof request>)
            [method.toLowerCase() as 'get'](`/api${variant}`)
            .send({});
        const anonymous = await call(request(t.app));
        if (anonymous.status < 300)
          reached.push(`anonymous ${method} ${variant} → ${anonymous.status}`);
        if (level === 'instance') {
          const asMember = await call(member.agent);
          if (asMember.status < 300)
            reached.push(`member ${method} ${variant} → ${asMember.status}`);
        }
      }
    }
    expect(reached).toEqual([]);
  });

  it('an unknown api path is still 404', async () => {
    t = await makeAuthApp();
    await request(t.app).get('/api/nothing-here').expect(404);
  });
});
