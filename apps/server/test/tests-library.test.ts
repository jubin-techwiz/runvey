import type request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AuthTestApp, invitePerson, makeAuthApp, setUpOwner } from './support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';

const PETS = `openapi: 3.0.3
info: { title: Pets, version: '1' }
servers: [ { url: 'https://pets.example.test' } ]
paths:
  /pets/{petId}:
    get:
      operationId: getPet
      parameters:
        - { name: petId, in: path, required: true, schema: { type: integer }, example: 7 }
        - { name: verbose, in: query, schema: { type: boolean }, example: true }
        - { name: limit, in: query, schema: { type: integer } }
        - { name: page, in: query, required: true, schema: { type: integer } }
        - { name: Authorization, in: header, schema: { type: string } }
        - { name: X-Trace, in: header, schema: { type: string }, example: abc }
      responses: { '200': { description: ok } }
  /pets:
    post:
      operationId: createPet
      requestBody: { required: true, content: { application/json: { schema: { type: object } } } }
      responses: { '201': { description: created } }
  /legacy:
    get: { responses: { '200': { description: ok } } }
`;
const PETS_V2 = PETS.replace(/ {2}\/legacy:\n.*\n$/, '');

const request0 = { method: 'GET', url: '/ping' };

describe('test library', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let sourceId: string;
  let apiIds: Record<string, string>;

  beforeEach(async () => {
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
    sourceId = (await owner.post('/api/imports').send({ content: PETS }).expect(201)).body.sourceId;
    const list = (await owner.get('/api/apis').expect(200)).body.apis as Array<{
      id: string;
      method: string;
      path: string;
    }>;
    apiIds = Object.fromEntries(list.map((a) => [`${a.method} ${a.path}`, a.id]));
  });
  afterEach(() => t.db.close());

  const fromApis = async (ids: string[]) =>
    (await owner.post('/api/tests/from-apis').send({ apiIds: ids }).expect(201)).body
      .tests as Array<{
      id: string;
      name: string;
      kind: string;
      detail: string;
    }>;

  it('creates a test from an endpoint the way Stitch did', async () => {
    const [summary] = await fromApis([apiIds['GET /pets/{petId}'] as string]);
    expect(summary).toMatchObject({
      kind: 'test-case',
      name: 'getPet',
      detail: 'GET /pets/{petId}',
    });
    const tc = (await owner.get(`/api/test-cases/${summary?.id}`).expect(200)).body;
    expect(tc).toMatchObject({
      apiId: apiIds['GET /pets/{petId}'],
      environmentId: null,
      request: {
        method: 'GET',
        url: '/pets/{petId}',
        pathParams: { petId: '7' },
        query: { verbose: 'true' },
        headers: { 'X-Trace': 'abc' },
      },
      assertions: [{ type: 'status', op: 'equals', expected: 200 }],
    });
    // a blank Authorization would switch off the environment's credentials, so it is left out
    expect(tc.request.headers).not.toHaveProperty('Authorization');
    expect(tc.request.body).toBeUndefined();

    const [post, legacy] = await fromApis([
      apiIds['POST /pets'] as string,
      apiIds['GET /legacy'] as string,
    ]);
    const created = (await owner.get(`/api/test-cases/${post?.id}`).expect(200)).body;
    expect(created.request.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(legacy?.name).toBe('GET /legacy');
  });

  // POST and PUT tests start with a body: the spec's example, or a sample from its schema.
  it('a test from an endpoint with a body starts with its example or a sample', async () => {
    const BODIES = `openapi: 3.0.3
info: { title: Shop, version: '1' }
paths:
  /orders:
    post:
      operationId: createOrder
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                id: { type: integer, readOnly: true }
                item: { type: string }
                quantity: { type: integer, minimum: 1 }
                status: { type: string, enum: [placed, paid] }
      responses: { '201': { description: created } }
  /orders/{orderId}:
    put:
      operationId: replaceOrder
      requestBody:
        content:
          application/json:
            schema: { type: object }
            examples:
              paid: { summary: A paid order, value: { item: lamp, status: paid } }
      responses: { '200': { description: ok } }
`;
    await owner.post('/api/imports').send({ content: BODIES }).expect(201);
    const list = (await owner.get('/api/apis').expect(200)).body.apis as Array<{
      id: string;
      path: string;
    }>;
    const idOf = (path: string) => list.find((a) => a.path === path)?.id as string;
    const [post, put] = await fromApis([idOf('/orders'), idOf('/orders/{orderId}')]);
    const bodyOf = async (id: string | undefined) =>
      JSON.parse((await owner.get(`/api/test-cases/${id}`).expect(200)).body.request.body);
    expect(await bodyOf(post?.id)).toEqual({ item: 'string', quantity: 1, status: 'placed' });
    // A named example is unwrapped to its value.
    expect(await bodyOf(put?.id)).toEqual({ item: 'lamp', status: 'paid' });
    const endpoint = (await owner.get(`/api/apis/${idOf('/orders/{orderId}')}`).expect(200)).body;
    expect(endpoint.requestBody.example).toEqual({ item: 'lamp', status: 'paid' });
  });

  it('optional query parameters without an example are left out of a new test', async () => {
    const [summary] = await fromApis([apiIds['GET /pets/{petId}'] as string]);
    const tc = (await owner.get(`/api/test-cases/${summary?.id}`).expect(200)).body;
    // limit is optional with no example (left out); page is required, so it stays for the person.
    expect(tc.request.query).toEqual({ verbose: 'true', page: '' });
  });

  it('duplicate names collide politely', async () => {
    const id = apiIds['GET /pets/{petId}'] as string;
    const [first] = await fromApis([id]);
    const [second] = await fromApis([id]);
    const [third] = await fromApis([id]);
    expect([first?.name, second?.name, third?.name]).toEqual([
      'getPet',
      'getPet (2)',
      'getPet (3)',
    ]);
    const copy = await owner.post(`/api/tests/${first?.id}/duplicate`).expect(201);
    expect(copy.body).toMatchObject({ name: 'getPet (copy)', kind: 'test-case' });
    await owner.post('/api/tests/00000000-0000-0000-0000-000000000000/duplicate').expect(404);
  });

  it('a stale save is 412', async () => {
    const tc = (
      await owner.post('/api/test-cases').send({ name: 'Ping', request: request0 }).expect(201)
    ).body;
    const ok = await owner
      .patch(`/api/test-cases/${tc.id}`)
      .send({ name: 'Ping 2', expectedUpdatedAt: tc.updatedAt })
      .expect(200);
    const stale = await owner
      .patch(`/api/test-cases/${tc.id}`)
      .send({ name: 'Ping 3', expectedUpdatedAt: tc.updatedAt })
      .expect(412);
    expect(stale.body.error.code).toBe('PRECONDITION_FAILED');
    expect((await owner.get(`/api/test-cases/${tc.id}`)).body.name).toBe(ok.body.name);
    // an environment from elsewhere is refused
    const unknown = await owner
      .post('/api/test-cases')
      .send({ name: 'x', request: request0, environmentId: crypto.randomUUID() })
      .expect(400);
    expect(unknown.body.error.message).toBe('Choose an environment from this workspace.');
    // a workflow and a suite check the same way
    const wf = (await owner.post('/api/workflows').send({ name: 'Flow' }).expect(201)).body;
    await owner.patch(`/api/workflows/${wf.id}`).send({ name: 'F2' }).expect(200);
    await owner
      .patch(`/api/workflows/${wf.id}`)
      .send({ name: 'F3', expectedUpdatedAt: wf.updatedAt })
      .expect(412);
  });

  it('viewers read but cannot write', async () => {
    const team = await owner.post('/api/workspaces').send({ name: 'QA team' }).expect(201);
    const wsId = team.body.id as string;
    const tc = await owner
      .post('/api/test-cases')
      .set(WS, wsId)
      .send({ name: 'Ping', request: request0 })
      .expect(201);
    const viewer = await invitePerson(t, owner, 'vic', { workspaceId: wsId, role: 'viewer' });
    const v = viewer.agent;
    await v.get('/api/tests').set(WS, wsId).expect(200);
    await v.get(`/api/test-cases/${tc.body.id}`).set(WS, wsId).expect(200);
    await v
      .post('/api/test-cases')
      .set(WS, wsId)
      .send({ name: 'x', request: request0 })
      .expect(403);
    await v.patch(`/api/test-cases/${tc.body.id}`).set(WS, wsId).send({ name: 'y' }).expect(403);
    await v.delete(`/api/test-cases/${tc.body.id}`).set(WS, wsId).expect(403);
    await v.post(`/api/tests/${tc.body.id}/duplicate`).set(WS, wsId).expect(403);
    await v
      .post('/api/tests/bulk-delete')
      .set(WS, wsId)
      .send({ ids: [tc.body.id] })
      .expect(403);
    await v.post('/api/workflows').set(WS, wsId).send({ name: 'x' }).expect(403);
    await v.post('/api/suites').set(WS, wsId).send({ name: 'x' }).expect(403);
    // another workspace's test is not found
    await owner.get(`/api/test-cases/${tc.body.id}`).expect(404);
  });

  it('a bulk delete dry run names who uses the tests and deletes nothing', async () => {
    const inner = (await owner.post('/api/workflows').send({ name: 'Pay' }).expect(201)).body;
    const outer = (
      await owner
        .post('/api/workflows')
        .send({
          name: 'Checkout',
          steps: [{ id: 's1', name: 'Pay', type: 'workflow', workflowId: inner.id }],
        })
        .expect(201)
    ).body;
    const preview = await owner
      .post('/api/tests/bulk-delete')
      .send({ ids: [inner.id], dryRun: true })
      .expect(200);
    expect(preview.body).toEqual({
      deleted: 0,
      usedBy: [{ id: outer.id, name: 'Checkout', kind: 'workflow' }],
    });
    await owner.get(`/api/workflows/${inner.id}`).expect(200);
    // selecting the user too means nobody is left to warn about
    const both = await owner
      .post('/api/tests/bulk-delete')
      .send({ ids: [inner.id, outer.id], dryRun: true })
      .expect(200);
    expect(both.body).toEqual({ deleted: 0, usedBy: [] });
  });

  it('deleting a nested workflow reports who uses it', async () => {
    const inner = (await owner.post('/api/workflows').send({ name: 'Pay' }).expect(201)).body;
    const outer = (
      await owner
        .post('/api/workflows')
        .send({
          name: 'Checkout',
          steps: [{ id: 's1', name: 'Pay', type: 'workflow', workflowId: inner.id }],
        })
        .expect(201)
    ).body;
    const suite = (
      await owner
        .post('/api/suites')
        .send({ name: 'Smoke', members: [{ kind: 'workflow', id: inner.id }] })
        .expect(201)
    ).body;
    // references must exist when saved
    await owner
      .post('/api/workflows')
      .send({
        name: 'Broken',
        steps: [{ id: 's1', name: 'x', type: 'workflow', workflowId: crypto.randomUUID() }],
      })
      .expect(400);
    await owner
      .post('/api/suites')
      .send({ name: 'Broken', members: [{ kind: 'test-case', id: crypto.randomUUID() }] })
      .expect(400);
    await owner
      .patch(`/api/workflows/${inner.id}`)
      .send({ steps: [{ id: 's1', name: 'Me', type: 'workflow', workflowId: inner.id }] })
      .expect(400);
    const deleted = await owner.delete(`/api/workflows/${inner.id}`).expect(200);
    expect(deleted.body).toEqual({
      ok: true,
      usedBy: [
        { id: outer.id, name: 'Checkout', kind: 'workflow' },
        { id: suite.id, name: 'Smoke', kind: 'suite' },
      ],
    });
    // the step still points at it; the run will say it was deleted
    expect((await owner.get(`/api/workflows/${outer.id}`)).body.steps[0].workflowId).toBe(inner.id);
    await owner.get(`/api/workflows/${inner.id}`).expect(404);
    // a save that keeps the stored reference still works (renaming isn't blocked by it)...
    const flow = (await owner.get(`/api/workflows/${outer.id}`)).body;
    await owner
      .patch(`/api/workflows/${outer.id}`)
      .send({ name: 'Checkout v2', steps: flow.steps })
      .expect(200);
    const smoke = (await owner.get(`/api/suites/${suite.id}`)).body;
    await owner
      .patch(`/api/suites/${suite.id}`)
      .send({ name: 'Smoke v2', members: smoke.members })
      .expect(200);
    // ...but a new reference to something that doesn't exist is still refused, and says so
    const added = await owner
      .patch(`/api/suites/${suite.id}`)
      .send({ members: [...smoke.members, { kind: 'workflow', id: crypto.randomUUID() }] })
      .expect(400);
    expect(added.body.error.message).toBe(
      "A test you added to this suite isn't in this workspace.",
    );
  });

  it('re-import shows removed endpoints that tests use', async () => {
    const [legacy] = await fromApis([apiIds['GET /legacy'] as string]);
    const preview = await owner
      .post(`/api/sources/${sourceId}/reimport/preview`)
      .send({ content: PETS_V2 })
      .expect(200);
    const removed = preview.body.changes.removed as Array<{ path: string; usage: unknown }>;
    expect(removed).toEqual([
      expect.objectContaining({
        path: '/legacy',
        usage: { tests: [{ id: legacy?.id, name: 'GET /legacy' }] },
      }),
    ]);
  });

  it('list merges kinds and filters by kind and text', async () => {
    await fromApis([apiIds['GET /pets/{petId}'] as string]);
    await owner.post('/api/workflows').send({
      name: 'Adopt a pet',
      steps: [
        { id: 'a', name: 'Get', type: 'api', apiId: apiIds['POST /pets'], request: request0 },
        { id: 'b', name: 'Wait', type: 'browser', browser: { actions: [] } },
      ],
    });
    await owner.post('/api/suites').send({ name: 'Pet smoke' }).expect(201);
    const all = (await owner.get('/api/tests').expect(200)).body;
    expect(all.total).toBe(3);
    expect(all.tests.map((x: { kind: string; detail: string }) => [x.kind, x.detail])).toEqual([
      ['suite', '0 tests'],
      ['workflow', '2 steps'],
      ['test-case', 'GET /pets/{petId}'],
    ]);
    const workflows = (await owner.get('/api/tests?kind=workflow').expect(200)).body;
    expect(workflows.tests.map((x: { name: string }) => x.name)).toEqual(['Adopt a pet']);
    const pet = (await owner.get('/api/tests?q=PET').expect(200)).body;
    expect(pet.total).toBe(3);
    const smoke = (await owner.get('/api/tests?q=smoke').expect(200)).body;
    expect(smoke.tests.map((x: { name: string }) => x.name)).toEqual(['Pet smoke']);
    // tests that use an endpoint: the workflow step counts
    const uses = (await owner.get(`/api/tests?apiId=${apiIds['POST /pets']}`).expect(200)).body;
    expect(uses.tests.map((x: { name: string }) => x.name)).toEqual(['Adopt a pet']);
    const paged = (await owner.get('/api/tests?pageSize=2&page=2').expect(200)).body;
    expect(paged).toMatchObject({
      total: 3,
      tests: [expect.objectContaining({ kind: 'test-case' })],
    });
    // bulk delete reports who still uses what it deleted
    const ids = all.tests.map((x: { id: string }) => x.id);
    const bulk = await owner.post('/api/tests/bulk-delete').send({ ids }).expect(200);
    expect(bulk.body).toEqual({ deleted: 3, usedBy: [] });
    expect((await owner.get('/api/tests').expect(200)).body.total).toBe(0);
  });
});
