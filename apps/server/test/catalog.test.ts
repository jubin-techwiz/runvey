import { readFileSync } from 'node:fs';
import type request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AuthTestApp, makeAuthApp, setUpOwner } from './support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const V2 = readFileSync(new URL('./fixtures/specs/petstore-v2.json', import.meta.url), 'utf8');

const shop = (version: string, paths: string) =>
  `openapi: 3.0.3\ninfo: { title: Shop, version: '${version}' }\nservers: [ { url: 'https://shop.example.test' } ]\npaths:\n${paths}`;
const V1 = shop(
  '1',
  `  /users:
    get:
      operationId: listUsers
      summary: List the users
      tags: [Users]
      parameters: [ { name: limit, in: query, required: false, schema: { type: integer } } ]
      responses: { '200': { description: ok } }
  /orders:
    post:
      operationId: createOrder
      tags: [Orders]
      requestBody: { required: true, content: { application/json: { schema: { type: object, properties: { qty: { type: integer } } } } } }
      responses: { '201': { description: created } }
  /legacy:
    get: { operationId: legacyThing, tags: [Orders], responses: { '200': { description: ok } } }
`,
);
const V2_SHOP = shop(
  '2',
  `  /users:
    get:
      operationId: listUsers
      summary: List the users
      tags: [Users]
      parameters: [ { name: limit, in: query, required: true, schema: { type: integer } } ]
      responses: { '200': { description: ok } }
  /orders:
    post:
      operationId: createOrder
      tags: [Orders]
      requestBody: { required: true, content: { application/json: { schema: { type: object, properties: { qty: { type: integer }, note: { type: string } } } } } }
      responses: { '201': { description: created } }
  /fresh:
    get: { operationId: freshThing, tags: [Orders], responses: { '200': { description: ok } } }
`,
);

describe('API catalog', () => {
  let t: AuthTestApp;
  let owner: Agent;
  beforeEach(async () => {
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
  });
  afterEach(() => {
    vi.useRealTimers();
    return t.db.close();
  });

  const importText = async (content: string) =>
    (await owner.post('/api/imports').send({ content }).expect(201)).body.sourceId as string;
  const apis = async (query = '') => (await owner.get(`/api/apis${query}`).expect(200)).body;
  const byOperation = async (operationId: string) =>
    ((await apis()).apis as Array<{ id: string; operationId: string }>).find(
      (a) => a.operationId === operationId,
    );

  it('search matches path, summary and operationId, ignoring case', async () => {
    await importText(V1);
    await importText(V2);
    const paths = async (q: string) =>
      ((await apis(`?q=${encodeURIComponent(q)}`)).apis as Array<{ path: string }>).map(
        (a) => a.path,
      );
    expect(await paths('LEGACY')).toEqual(['/legacy']);
    expect(await paths('list the')).toEqual(['/users']);
    expect(await paths('createorder')).toEqual(['/orders']);
    expect(await paths('100%_')).toEqual([]);
    const all = await apis();
    expect(all.total).toBe(9);
    const page = await apis('?limit=2&offset=1');
    expect(page.apis).toHaveLength(2);
    expect(page.total).toBe(9);
  });

  it('filters by tag, source and method, and lists tags', async () => {
    const shopId = await importText(V1);
    await importText(V2);
    expect(((await apis('?tag=Orders')).apis as unknown[]).length).toBe(2);
    expect((await apis(`?sourceId=${shopId}`)).total).toBe(3);
    expect(
      (await apis('?method=POST')).apis.every((a: { method: string }) => a.method === 'POST'),
    ).toBe(true);
    const tags = await owner.get(`/api/apis/tags?sourceId=${shopId}`).expect(200);
    expect(tags.body.tags).toEqual([
      { name: 'Orders', count: 2 },
      { name: 'Users', count: 1 },
    ]);
  });

  it('reads and edits one endpoint', async () => {
    await importText(V1);
    const listed = await byOperation('listUsers');
    const one = await owner.get(`/api/apis/${listed?.id}`).expect(200);
    expect(one.body).toMatchObject({
      method: 'GET',
      path: '/users',
      edited: false,
      parameters: [expect.objectContaining({ name: 'limit' })],
    });
    const same = await owner
      .patch(`/api/apis/${listed?.id}`)
      .send({ summary: 'List the users' })
      .expect(200);
    expect(same.body.edited).toBe(false);
    const changed = await owner
      .patch(`/api/apis/${listed?.id}`)
      .send({ summary: 'Everyone' })
      .expect(200);
    expect(changed.body).toMatchObject({ summary: 'Everyone', edited: true });
    await owner.get('/api/apis/00000000-0000-0000-0000-000000000000').expect(404);
  });

  describe('re-import', () => {
    it('previews the changes, then applies them keeping endpoint ids', async () => {
      const sourceId = await importText(V1);
      const before = await byOperation('listUsers');
      const preview = await owner
        .post(`/api/sources/${sourceId}/reimport/preview`)
        .send({ content: V2_SHOP })
        .expect(200);
      const { changes } = preview.body;
      expect(changes.added).toEqual([expect.objectContaining({ path: '/fresh' })]);
      expect(changes.removed).toEqual([expect.objectContaining({ path: '/legacy' })]);
      const users = changes.changed.find((c: { path: string }) => c.path === '/users');
      expect(users).toMatchObject({
        level: 'breaking',
        details: [expect.objectContaining({ code: 'request-param-required' })],
      });
      const orders = changes.changed.find((c: { path: string }) => c.path === '/orders');
      expect(orders).toMatchObject({ level: 'non-breaking' });
      expect(changes.counts).toMatchObject({ added: 1, removed: 1, changed: 2, breaking: 2 });
      // A preview writes nothing.
      expect((await apis()).total).toBe(3);

      await owner
        .post(`/api/sources/${sourceId}/reimport/apply`)
        .send({ previewId: preview.body.previewId, keepEdited: true })
        .expect(200);
      const after = await apis();
      expect((after.apis as Array<{ path: string }>).map((a) => a.path).sort()).toEqual([
        '/fresh',
        '/orders',
        '/users',
      ]);
      expect((await byOperation('listUsers'))?.id).toBe(before?.id);
      const users2 = await owner.get(`/api/apis/${before?.id}`).expect(200);
      expect(users2.body.parameters[0]).toMatchObject({ name: 'limit', required: true });
      const [source] = (await owner.get('/api/sources').expect(200)).body.sources;
      expect(source.apiCount).toBe(3);
      // Used once.
      await owner
        .post(`/api/sources/${sourceId}/reimport/apply`)
        .send({ previewId: preview.body.previewId, keepEdited: true })
        .expect(410);
    });

    it('an edited endpoint is kept on apply, unless asked to replace it', async () => {
      const sourceId = await importText(V1);
      const legacy = await byOperation('legacyThing');
      const users = await byOperation('listUsers');
      await owner.patch(`/api/apis/${legacy?.id}`).send({ summary: 'Still needed' }).expect(200);
      await owner.patch(`/api/apis/${users?.id}`).send({ summary: 'Ours' }).expect(200);

      const p1 = await owner
        .post(`/api/sources/${sourceId}/reimport/preview`)
        .send({ content: V2_SHOP })
        .expect(200);
      expect(p1.body.changes.edited).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ apiId: legacy?.id, inSpec: false }),
          expect.objectContaining({ apiId: users?.id, inSpec: true }),
        ]),
      );
      await owner
        .post(`/api/sources/${sourceId}/reimport/apply`)
        .send({ previewId: p1.body.previewId, keepEdited: true })
        .expect(200);
      expect((await owner.get(`/api/apis/${legacy?.id}`).expect(200)).body).toMatchObject({
        summary: 'Still needed',
        edited: true,
      });
      expect((await owner.get(`/api/apis/${users?.id}`).expect(200)).body).toMatchObject({
        summary: 'Ours',
        edited: true,
      });

      const p2 = await owner
        .post(`/api/sources/${sourceId}/reimport/preview`)
        .send({ content: V2_SHOP })
        .expect(200);
      await owner
        .post(`/api/sources/${sourceId}/reimport/apply`)
        .send({ previewId: p2.body.previewId, keepEdited: false })
        .expect(200);
      await owner.get(`/api/apis/${legacy?.id}`).expect(404);
      expect((await owner.get(`/api/apis/${users?.id}`).expect(200)).body).toMatchObject({
        summary: 'List the users',
        edited: false,
      });
    });

    it('says when nothing changed', async () => {
      const sourceId = await importText(V1);
      const p = await owner
        .post(`/api/sources/${sourceId}/reimport/preview`)
        .send({ content: V1 })
        .expect(200);
      expect(p.body.changes).toMatchObject({
        unchanged: true,
        counts: { added: 0, removed: 0, changed: 0, edited: 0 },
      });
    });

    it('refuses a definition of another kind', async () => {
      const sourceId = await importText(V1);
      const collection = readFileSync(
        new URL('./fixtures/specs/collection-v21.json', import.meta.url),
        'utf8',
      );
      const res = await owner
        .post(`/api/sources/${sourceId}/reimport/preview`)
        .send({ content: collection })
        .expect(422);
      expect(res.body.error.message).toBe(
        'This is a Postman collection, but this source is an OpenAPI definition.',
      );
    });

    it('an expired preview is 410', async () => {
      const sourceId = await importText(V1);
      const p = await owner
        .post(`/api/sources/${sourceId}/reimport/preview`)
        .send({ content: V2_SHOP })
        .expect(200);
      vi.useFakeTimers({ now: Date.now() + 16 * 60_000, toFake: ['Date'] });
      const res = await owner
        .post(`/api/sources/${sourceId}/reimport/apply`)
        .send({ previewId: p.body.previewId, keepEdited: true })
        .expect(410);
      expect(res.body.error).toEqual({
        code: 'GONE',
        message: 'This preview has expired. Run the comparison again.',
      });
    });
  });
});
