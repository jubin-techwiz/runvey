import { sql } from 'drizzle-orm';
import { pgTable, text } from 'drizzle-orm/pg-core';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { notFound } from '../src/errors.ts';
import { WorkspaceRepository } from '../src/repositories/workspace-repository.ts';
import {
  type AuthTestApp,
  invitePerson,
  makeAuthApp,
  type Person,
  setUpOwner,
  workspacesOf,
} from './support/auth.ts';

const WS = 'x-runvey-workspace';

// A workspace-owned table that exists only in this test, behind a read route.
const probe = pgTable('probe', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  name: text('name').notNull(),
});
class ProbeRepository extends WorkspaceRepository<typeof probe> {}

describe('workspaces and members', () => {
  let t: AuthTestApp;
  let owner: ReturnType<typeof request.agent>;

  beforeEach(async () => {
    t = await makeAuthApp(
      {},
      (api) => {
        api.get('/probe/:id', async (req, res) => {
          const row = await new ProbeRepository(t.db.db, probe).findById(req.params.id);
          if (!row) throw notFound('No such probe.');
          res.json(row);
        });
      },
      { 'GET /probe/:id': 'read' },
    );
    await t.db.db.execute(
      sql`create table probe (id text primary key, workspace_id text not null, name text not null)`,
    );
    owner = (await setUpOwner(t)).agent;
  });
  afterEach(() => t.db.close());

  async function team(name = 'Payments QA') {
    const res = await owner.post('/api/workspaces').send({ name }).expect(201);
    return res.body as { id: string; role: string; kind: string };
  }

  it('every new user gets a Personal workspace they own', async () => {
    const { list, personal } = await workspacesOf(owner);
    expect(list).toHaveLength(1);
    expect(personal).toMatchObject({ name: 'Personal', role: 'owner', kind: 'personal' });
    const person = await invitePerson(t, owner, 'pat');
    const theirs = await workspacesOf(person.agent);
    expect(theirs.personal.id).not.toBe(personal.id);
  });

  it('creates a team workspace with its creator as owner', async () => {
    const created = await team();
    expect(created).toMatchObject({ kind: 'team', role: 'owner', name: 'Payments QA' });
    await owner.post('/api/workspaces').send({ name: ' payments  qa ' }).expect(409);
    const { list } = await workspacesOf(owner);
    expect(list.map((w) => w.name)).toEqual(['Personal', 'Payments QA']);
  });

  it('only an instance admin creates team workspaces', async () => {
    const person = await invitePerson(t, owner, 'pat');
    await person.agent.post('/api/workspaces').send({ name: 'Mine' }).expect(403);
  });

  it('foreign workspace header is refused', async () => {
    const { personal } = await workspacesOf(owner);
    const person = await invitePerson(t, owner, 'pat');
    const res = await person.agent.get(`/api/workspaces/${personal.id}/members`).expect(403);
    expect(res.body.error).toEqual({
      code: 'FORBIDDEN',
      message: "You don't have access to this workspace.",
    });
    await person.agent.get('/api/probe/anything').set(WS, personal.id).expect(403);
    // A workspace that does not exist gets the same answer, so ids reveal nothing.
    const missing = await person.agent.get('/api/probe/anything').set(WS, 'no-such-workspace');
    expect(missing.status).toBe(403);
    expect(missing.body).toEqual(res.body);
  });

  it('foreign object id is not found', async () => {
    const { personal } = await workspacesOf(owner);
    await t.db.db.execute(
      sql`insert into probe (id, workspace_id, name) values ('p1', ${personal.id}, 'secret')`,
    );
    await owner.get('/api/probe/p1').expect(200);
    const person = await invitePerson(t, owner, 'pat');
    const res = await person.agent.get('/api/probe/p1').expect(404);
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });

  it('without the header a request runs in the personal workspace', async () => {
    const { personal } = await workspacesOf(owner);
    await t.db.db.execute(
      sql`insert into probe (id, workspace_id, name) values ('p2', ${personal.id}, 'mine')`,
    );
    const ws = await team();
    await owner.get('/api/probe/p2').expect(200);
    await owner.get('/api/probe/p2').set(WS, ws.id).expect(404);
  });

  describe('in a team workspace', () => {
    let ws: { id: string };
    let pat: Person;
    beforeEach(async () => {
      ws = await team();
      pat = await invitePerson(t, owner, 'pat', { workspaceId: ws.id, role: 'viewer' });
    });

    it('an invitation adds the person to the workspace with its role', async () => {
      const { list } = await workspacesOf(pat.agent);
      expect(list.find((w) => w.id === ws.id)?.role).toBe('viewer');
      const members = await owner.get(`/api/workspaces/${ws.id}/members`).expect(200);
      expect(
        members.body.members.map((m: { username: string; role: string }) => [m.username, m.role]),
      ).toEqual([
        ['owner', 'owner'],
        ['pat', 'viewer'],
      ]);
    });

    it('role levels: viewer reads, editor writes, admin manages', async () => {
      await pat.agent.get(`/api/workspaces/${ws.id}/members`).expect(200);
      const refused = await pat.agent
        .patch(`/api/workspaces/${ws.id}`)
        .send({ name: 'Renamed' })
        .expect(403);
      expect(refused.body.error.code).toBe('FORBIDDEN');
      await owner
        .patch(`/api/workspaces/${ws.id}/members/${pat.user.id}`)
        .send({ role: 'editor' })
        .expect(200);
      await pat.agent.patch(`/api/workspaces/${ws.id}`).send({ name: 'Renamed' }).expect(403);
      await owner
        .patch(`/api/workspaces/${ws.id}/members/${pat.user.id}`)
        .send({ role: 'admin' })
        .expect(200);
      await pat.agent.patch(`/api/workspaces/${ws.id}`).send({ name: 'Renamed' }).expect(200);
    });

    it('removed member loses access', async () => {
      await pat.agent.get(`/api/workspaces/${ws.id}/members`).expect(200);
      await owner.delete(`/api/workspaces/${ws.id}/members/${pat.user.id}`).expect(200);
      await pat.agent.get(`/api/workspaces/${ws.id}/members`).expect(403);
      await pat.agent.get('/api/probe/x').set(WS, ws.id).expect(403);
      // Still signed in, with their own workspace.
      await pat.agent.get('/api/workspaces').expect(200);
      expect(t.events.map((e) => e.type)).toContain('member.removed');
    });

    it("last owner can't be removed or demoted", async () => {
      const ownerId = (await owner.get('/api/auth/state')).body.user.id;
      const demote = await owner
        .patch(`/api/workspaces/${ws.id}/members/${ownerId}`)
        .send({ role: 'admin' })
        .expect(409);
      expect(demote.body.error).toEqual({
        code: 'CONFLICT',
        message: 'A workspace needs at least one owner.',
      });
      await owner.delete(`/api/workspaces/${ws.id}/members/${ownerId}`).expect(409);
      // With a second owner, the first may step down.
      await owner
        .patch(`/api/workspaces/${ws.id}/members/${pat.user.id}`)
        .send({ role: 'owner' })
        .expect(200);
      await owner
        .patch(`/api/workspaces/${ws.id}/members/${ownerId}`)
        .send({ role: 'admin' })
        .expect(200);
    });

    it('only an owner grants or changes the owner role', async () => {
      await owner
        .patch(`/api/workspaces/${ws.id}/members/${pat.user.id}`)
        .send({ role: 'admin' })
        .expect(200);
      const ownerId = (await owner.get('/api/auth/state')).body.user.id;
      const res = await pat.agent
        .patch(`/api/workspaces/${ws.id}/members/${pat.user.id}`)
        .send({ role: 'owner' })
        .expect(403);
      expect(res.body.error.message).toBe('Only an owner can grant or change the owner role.');
      await pat.agent.delete(`/api/workspaces/${ws.id}/members/${ownerId}`).expect(403);
    });

    it('archived workspace is read-only', async () => {
      await owner.post(`/api/workspaces/${ws.id}/archive`).expect(200);
      const res = await owner
        .patch(`/api/workspaces/${ws.id}`)
        .send({ name: 'Renamed' })
        .expect(409);
      expect(res.body.error).toEqual({ code: 'CONFLICT', message: 'This workspace is archived.' });
      await owner.get(`/api/workspaces/${ws.id}/members`).expect(200);
      const restored = await owner.post(`/api/workspaces/${ws.id}/restore`).expect(200);
      expect(restored.body.status).toBe('active');
      await owner.patch(`/api/workspaces/${ws.id}`).send({ name: 'Renamed' }).expect(200);
    });

    it('adds an existing account by id, once', async () => {
      const sam = await invitePerson(t, owner, 'sam');
      const candidates = await owner.get(`/api/workspaces/${ws.id}/member-candidates`).expect(200);
      expect(candidates.body.candidates.map((c: { username: string }) => c.username)).toEqual([
        'sam',
      ]);
      await owner
        .post(`/api/workspaces/${ws.id}/members`)
        .send({ userId: sam.user.id, role: 'editor' })
        .expect(201);
      await owner
        .post(`/api/workspaces/${ws.id}/members`)
        .send({ userId: sam.user.id, role: 'editor' })
        .expect(409);
      await owner
        .post(`/api/workspaces/${ws.id}/members`)
        .send({ userId: 'nobody', role: 'editor' })
        .expect(404);
    });

    it('only a Runvey admin invites new people', async () => {
      await owner
        .patch(`/api/workspaces/${ws.id}/members/${pat.user.id}`)
        .send({ role: 'admin' })
        .expect(200);
      const res = await pat.agent
        .post(`/api/workspaces/${ws.id}/invitations`)
        .send({ role: 'viewer' })
        .expect(403);
      expect(res.body.error.message).toBe('Ask a Runvey admin to invite new people.');
    });
  });

  it('a personal workspace has no other members', async () => {
    const { personal } = await workspacesOf(owner);
    const pat = await invitePerson(t, owner, 'pat');
    const res = await owner
      .post(`/api/workspaces/${personal.id}/members`)
      .send({ userId: pat.user.id, role: 'viewer' })
      .expect(400);
    expect(res.body.error.message).toBe('A personal workspace has no other members.');
  });

  it('lists users for instance admins only', async () => {
    const pat = await invitePerson(t, owner, 'pat');
    const res = await owner.get('/api/users').expect(200);
    expect(res.body.users.map((u: { username: string }) => u.username)).toEqual(['owner', 'pat']);
    expect(JSON.stringify(res.body)).not.toMatch(/scrypt|passwordHash/);
    await pat.agent.get('/api/users').expect(403);
  });

  it('invitation preview names the workspace', async () => {
    const ws = await team('Mobile QA');
    const created = await owner
      .post(`/api/workspaces/${ws.id}/invitations`)
      .send({ role: 'editor' })
      .expect(201);
    expect(created.body.link).toMatch(/\/accept-invite#token=[A-Za-z0-9_-]{43}$/);
    const token = new URL(created.body.link).hash.replace('#token=', '');
    const res = await request(t.app).post('/api/invitations/preview').send({ token }).expect(200);
    expect(res.body).toMatchObject({ workspaceName: 'Mobile QA', role: 'editor' });
  });
});
