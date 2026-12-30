import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createDb } from '../../src/db/client.ts';
import { MIGRATIONS_DIR, migrateDb } from '../../src/db/migrate.ts';
import { type AuthTestApp, invitePerson, makeAuthApp, setUpOwner } from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';
const step = (id: string, name: string, url = '/x') => ({
  id,
  name,
  type: 'api',
  request: { method: 'GET', url },
});
const steps = [step('s1', 'Sign in'), step('s2', 'Get pet')];

describe('workflow history', () => {
  let t: AuthTestApp;
  let owner: Agent;
  afterEach(() => t?.db.close());
  const setUp = async (env: Record<string, string> = {}) => {
    t = await makeAuthApp(env);
    owner = (await setUpOwner(t)).agent;
  };
  const create = async (body: Record<string, unknown> = {}) =>
    (
      await owner
        .post('/api/workflows')
        .send({ name: 'Checkout', steps, ...body })
        .expect(201)
    ).body;
  const versions = async (id: string) =>
    (await owner.get(`/api/workflows/${id}/versions`).expect(200)).body.versions as Array<{
      version: number;
      current: boolean;
      change: { by: string | null; via: string; summary: string; at: string } | null;
    }>;

  it("creating a workflow writes version 1, 'Created', by its author", async () => {
    await setUp();
    const wf = await create();
    expect(wf.version).toBe(1);
    expect(wf.lastChange).toMatchObject({ by: 'Olive Owner', via: 'created', summary: 'Created' });
    const list = await versions(wf.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ version: 1, current: true, change: { via: 'created' } });
  });

  it('a save that changes the steps writes the next version with a summary', async () => {
    await setUp();
    const wf = await create({ steps: [step('s1', 'Sign in'), step('s2', 'Fetch pet')] });
    const saved = (
      await owner
        .patch(`/api/workflows/${wf.id}`)
        .send({ steps, expectedUpdatedAt: wf.updatedAt })
        .expect(200)
    ).body;
    expect(saved.version).toBe(2);
    expect(saved.lastChange).toMatchObject({
      via: 'edited',
      by: 'Olive Owner',
      summary: 'Changed step 2 "Get pet"',
    });
    expect((await versions(wf.id)).map((v) => [v.version, v.current])).toEqual([
      [2, true],
      [1, false],
    ]);
    const v1 = (await owner.get(`/api/workflows/${wf.id}/versions/1`).expect(200)).body;
    expect(v1.content.steps[1].name).toBe('Fetch pet');
    expect(v1.content).toMatchObject({ name: 'Checkout', environmentId: null, variables: [] });
  });

  it('a save that changes nothing writes no version', async () => {
    await setUp();
    const wf = await create();
    await owner.patch(`/api/workflows/${wf.id}`).send({ name: 'Checkout', steps }).expect(200);
    const again = await owner.patch(`/api/workflows/${wf.id}`).send({ steps }).expect(200);
    expect(again.body.version).toBe(1);
    expect(await versions(wf.id)).toHaveLength(1);
  });

  it('restoring writes the old content as a new version', async () => {
    await setUp();
    const wf = await create();
    await owner.patch(`/api/workflows/${wf.id}`).send({ name: 'Renamed' }).expect(200);
    const res = (
      await owner.post(`/api/workflows/${wf.id}/versions/1/restore`).send({}).expect(200)
    ).body;
    expect(res.notice).toBeNull();
    expect(res.workflow).toMatchObject({ version: 3, name: 'Checkout' });
    expect(res.workflow.lastChange).toMatchObject({
      via: 'restored',
      summary: 'Restored version 1',
    });
    const v1 = (await owner.get(`/api/workflows/${wf.id}/versions/1`).expect(200)).body.content;
    const v3 = (await owner.get(`/api/workflows/${wf.id}/versions/3`).expect(200)).body.content;
    expect(v3).toEqual(v1);
    expect((await versions(wf.id)).map((v) => v.version)).toEqual([3, 2, 1]);
  });

  it('a restored version whose environment was deleted has no environment, and says so', async () => {
    await setUp();
    const env = (
      await owner.post('/api/environments').send({ name: 'Old', baseUrl: 'https://old.example' })
    ).body.id as string;
    const wf = await create({ environmentId: env });
    await owner.patch(`/api/workflows/${wf.id}`).send({ environmentId: null }).expect(200);
    await owner.delete(`/api/environments/${env}`).expect(200);
    const res = (
      await owner.post(`/api/workflows/${wf.id}/versions/1/restore`).send({}).expect(200)
    ).body;
    expect(res.notice).toBe(
      'The environment that version used was deleted, so the workflow now has no environment.',
    );
    expect(res.workflow.environmentId).toBeNull();
  });

  it('a stale restore is refused', async () => {
    await setUp();
    const wf = await create();
    await owner.patch(`/api/workflows/${wf.id}`).send({ name: 'Renamed' }).expect(200);
    await owner
      .post(`/api/workflows/${wf.id}/versions/1/restore`)
      .send({ expectedUpdatedAt: wf.updatedAt })
      .expect(412);
  });

  it('only the newest RUNVEY_WORKFLOW_VERSIONS are kept', async () => {
    await setUp({ RUNVEY_WORKFLOW_VERSIONS: '3' });
    const wf = await create();
    for (const name of ['A', 'B', 'C', 'D']) {
      await owner.patch(`/api/workflows/${wf.id}`).send({ name }).expect(200);
    }
    expect((await versions(wf.id)).map((v) => v.version)).toEqual([5, 4, 3]);
    const gone = await owner.get(`/api/workflows/${wf.id}/versions/1`).expect(404);
    expect(gone.body.error.message).toBe('That version is no longer kept.');
    const restore = await owner.post(`/api/workflows/${wf.id}/versions/1/restore`).send({});
    expect(restore.status).toBe(404);
  });

  it('two saves at once get distinct versions', async () => {
    await setUp();
    const wf = await create();
    const [a, b] = await Promise.all([
      owner.patch(`/api/workflows/${wf.id}`).send({ name: 'A' }),
      owner.patch(`/api/workflows/${wf.id}`).send({ name: 'B' }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(new Set([a.body.version, b.body.version])).toEqual(new Set([2, 3]));
    expect((await versions(wf.id)).map((v) => v.version)).toEqual([3, 2, 1]);
  });

  it('a viewer can read history but not restore', async () => {
    await setUp();
    const team = await owner.post('/api/workspaces').send({ name: 'QA team' }).expect(201);
    const wsId = team.body.id as string;
    const wf = (
      await owner.post('/api/workflows').set(WS, wsId).send({ name: 'F', steps }).expect(201)
    ).body;
    const viewer = (await invitePerson(t, owner, 'vic', { workspaceId: wsId, role: 'viewer' }))
      .agent;
    await viewer.get(`/api/workflows/${wf.id}/versions`).set(WS, wsId).expect(200);
    await viewer.get(`/api/workflows/${wf.id}/versions/1`).set(WS, wsId).expect(200);
    await viewer
      .post(`/api/workflows/${wf.id}/versions/1/restore`)
      .set(WS, wsId)
      .send({})
      .expect(403);
  });

  it("another workspace's workflow history is not found", async () => {
    await setUp();
    const team = await owner.post('/api/workspaces').send({ name: 'QA team' }).expect(201);
    const wf = (
      await owner.post('/api/workflows').set(WS, team.body.id).send({ name: 'F' }).expect(201)
    ).body;
    await owner.get(`/api/workflows/${wf.id}/versions`).expect(404);
    await owner.get(`/api/workflows/${wf.id}/versions/1`).expect(404);
    await owner.post(`/api/workflows/${wf.id}/versions/1/restore`).send({}).expect(404);
  });

  it('deleting a workflow deletes its versions', async () => {
    await setUp();
    const wf = await create();
    await owner.delete(`/api/workflows/${wf.id}`).expect(200);
    const left = await t.db.db.execute(
      sql`select count(*)::int as n from workflow_versions where workflow_id = ${wf.id}`,
    );
    expect((left as unknown as { rows: { n: number }[] }).rows[0]?.n).toBe(0);
  });
});

// The harness can't stop partway through the migrations, so this one builds a copy of the
// migrations folder without 0007, adds a workflow, then applies the rest.
describe('the workflow history migration', () => {
  it('the migration gives an existing workflow version 1 with no author', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'runvey-migrations-'));
    const handle = await createDb('pglite:memory');
    try {
      cpSync(MIGRATIONS_DIR, dir, { recursive: true });
      const journalPath = join(dir, 'meta', '_journal.json');
      const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
        entries: { tag: string }[];
      };
      const at = journal.entries.findIndex((e) => e.tag.startsWith('0007_'));
      expect(at).toBeGreaterThan(0);
      writeFileSync(
        journalPath,
        JSON.stringify({ ...journal, entries: journal.entries.slice(0, at) }),
      );
      await migrate(handle.db as never, { migrationsFolder: dir });

      await handle.db.execute(sql`insert into users (id, username, display_name, password_hash, instance_role)
        values ('u1', 'ada', 'Ada', 'x', 'owner')`);
      await handle.db.execute(
        sql`insert into workspaces (id, name, kind, owner_user_id) values ('w1', 'Ada', 'personal', 'u1')`,
      );
      await handle.db.execute(sql`insert into workflows (id, workspace_id, name, tags, steps)
        values ('f1', 'w1', 'Old flow', '{smoke}', '[{"id":"s1","name":"Ping","type":"api","request":{"method":"GET","url":"/ping"}}]')`);

      await migrateDb(handle);
      const rows = (await handle.db.execute(
        sql`select w.version as current, v.version, v.content, v.change from workflows w
            join workflow_versions v on v.workflow_id = w.id where w.id = 'f1'`,
      )) as unknown as {
        rows: {
          current: number;
          version: number;
          content: Record<string, unknown>;
          change: unknown;
        }[];
      };
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]).toMatchObject({ current: 1, version: 1, change: null });
      expect(rows.rows[0]?.content).toMatchObject({
        name: 'Old flow',
        description: '',
        tags: ['smoke'],
        environmentId: null,
        variables: [],
        steps: [{ id: 's1', name: 'Ping' }],
      });
    } finally {
      await handle.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
