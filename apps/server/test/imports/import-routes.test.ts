import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'drizzle-orm';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { selectRows } from '../../src/db/client.ts';
import {
  type AuthTestApp,
  invitePerson,
  makeAuthApp,
  setUpOwner,
  workspacesOf,
} from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;
const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/specs/${name}`, import.meta.url), 'utf8');
const V2 = fixture('petstore-v2.json');
const V3 = fixture('petstore-v3.yaml');
const COLLECTION = fixture('collection-v21.json');
const OVERSIZED = `{"openapi":"3.0.0","x":"${'x'.repeat(30 * 1024 * 1024)}"}`;

let base = '';
const server = http.createServer((req, res) => {
  switch (req.url) {
    case '/v3.yaml':
      return res.writeHead(200, { 'content-type': 'application/yaml' }).end(V3);
    case '/to-metadata':
      return res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }).end();
    case '/huge.json':
      return res.writeHead(200, { 'content-type': 'application/json' }).end(OVERSIZED);
    case '/swagger-config':
      return res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          configUrl: '/swagger-config',
          urls: [{ name: 'public', url: '/v3.yaml' }],
          'urls.primaryName': 'public',
        }),
      );
    default:
      return res.writeHead(404).end();
  }
});

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('importing definitions', () => {
  let t: AuthTestApp;
  let owner: Agent;
  beforeEach(async () => {
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
  });
  afterEach(() => t.db.close());

  const sources = async (agent: Agent = owner) =>
    (await agent.get('/api/sources').expect(200)).body.sources;

  it('imports petstore v2 and v3', async () => {
    const fromUrl = await owner
      .post('/api/imports')
      .send({ url: `${base}/v3.yaml` })
      .expect(201);
    expect(fromUrl.body).toMatchObject({ apiCount: 5, warnings: [] });
    const pasted = await owner.post('/api/imports').send({ content: V2 }).expect(201);
    expect(pasted.body.apiCount).toBe(6);

    const list = await sources();
    expect(list).toEqual([
      expect.objectContaining({
        name: 'Petstore (Swagger 2.0)',
        type: 'openapi',
        origin: 'paste',
        location: null,
        specVersion: 'Swagger 2.0',
        apiCount: 6,
      }),
      expect.objectContaining({
        name: 'Petstore (OpenAPI 3)',
        origin: 'url',
        location: `${base}/v3.yaml`,
        specVersion: 'OpenAPI 3.0',
        apiCount: 5,
        detectedBaseUrl: 'https://{{region}}.petstore.example.test/api',
        variables: [{ name: 'region', value: 'eu', secret: false }],
      }),
    ]);
    const methods = await selectRows<{ method: string; path: string }>(
      t.db,
      sql`select d.method, d.path from api_definitions d join api_sources s on s.id = d.source_id where s.origin = 'paste' order by d.path, d.method`,
    );
    expect(methods).toHaveLength(6);
    expect(new Set(methods.map((m) => m.method))).toEqual(
      new Set(['GET', 'POST', 'PUT', 'DELETE']),
    );
  });

  it('imports a Postman 2.1 collection with folders as tags', async () => {
    const res = await owner
      .post('/api/imports/upload')
      .attach('file', Buffer.from(COLLECTION), 'collection-v21.json')
      .expect(201);
    expect(res.body.apiCount).toBeGreaterThan(0);
    const [source] = await sources();
    expect(source).toMatchObject({
      type: 'postman',
      origin: 'file',
      location: 'collection-v21.json',
    });
    const tags = await selectRows<{ tag: string }>(
      t.db,
      sql`select distinct tag from api_definitions order by tag`,
    );
    expect(tags.map((r) => r.tag)).toEqual(expect.arrayContaining(['Orders', 'Orders / Refunds']));
  });

  it('detects format and refuses unknown with 422 "This file isn\'t an OpenAPI or Postman definition."', async () => {
    const res = await owner.post('/api/imports').send({ content: '{"hello":"world"}' }).expect(422);
    expect(res.body.error).toEqual({
      code: 'INVALID_DEFINITION',
      message: "This file isn't an OpenAPI or Postman definition.",
    });
  });

  it('import refuses metadata redirect', async () => {
    const res = await owner
      .post('/api/imports')
      .send({ url: `${base}/to-metadata` })
      .expect(400);
    expect(res.body.error.code).toBe('BLOCKED_DESTINATION');
    expect(await sources()).toEqual([]);
  });

  it('oversized spec is 413', async () => {
    const fromUrl = await owner
      .post('/api/imports')
      .send({ url: `${base}/huge.json` })
      .expect(413);
    expect(fromUrl.body.error).toEqual({
      code: 'PAYLOAD_TOO_LARGE',
      message: 'The response is larger than 30 MB.',
    });
    await owner
      .post('/api/imports/upload')
      .attach('file', Buffer.from(OVERSIZED), 'huge.json')
      .expect(413);
    await owner.post('/api/imports').send({ content: OVERSIZED }).expect(413);
  });

  it('large bodies are not read before sign-in', async () => {
    // Declares a body over every limit and sends a few bytes of it. Signed out, the answer is 401
    // straight away: the body is never read, so it can't be measured against a limit (413).
    const server = t.app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    const statusOf = (path: string) =>
      new Promise<number>((resolve, reject) => {
        const req = http.request({
          host: '127.0.0.1',
          port,
          path,
          method: 'POST',
          headers: { 'content-type': 'application/json', 'content-length': 33 * 1024 * 1024 },
        });
        req.on('response', (res) => {
          resolve(res.statusCode ?? 0);
          req.destroy();
        });
        req.on('error', reject);
        req.write('{"content":"');
      });
    try {
      for (const path of ['/api/imports', '/api/sources/s1/reimport/preview', '/api/try']) {
        expect([path, await statusOf(path)]).toEqual([path, 401]);
      }
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  });

  it('yaml bomb is 422', async () => {
    const lines = ['a0: &a0 [x, x, x, x, x, x, x, x, x, x]'];
    for (let i = 1; i < 12; i++) {
      const prev = `*a${i - 1}`;
      lines.push(`a${i}: &a${i} [${Array(10).fill(prev).join(', ')}]`);
    }
    const res = await owner
      .post('/api/imports')
      .send({ content: lines.join('\n') })
      .expect(422);
    expect(res.body.error.message).toMatch(/too many aliases/);
  });

  it('ref cycle is 422', async () => {
    const cyclic = JSON.stringify({
      openapi: '3.0.0',
      info: { title: 'Loop', version: '1' },
      paths: { '/a': { $ref: '#/paths/~1b' }, '/b': { $ref: '#/paths/~1a' } },
    });
    const res = await owner.post('/api/imports').send({ content: cyclic }).expect(422);
    expect(res.body.error).toMatchObject({
      code: 'INVALID_DEFINITION',
      message: expect.stringMatching(/\$ref cycle/),
    });
    await owner.get('/api/health').expect(200);
  });

  it('source credentials are encrypted and masked', async () => {
    await owner
      .post('/api/imports/upload')
      .attach('file', Buffer.from(COLLECTION), 'collection-v21.json')
      .expect(201);
    const raw = JSON.stringify(
      await selectRows(t.db, sql`select source_variables, source_default_headers from api_sources`),
    );
    expect(raw).not.toContain('collection-token-value-0001');
    expect(raw).toMatch(/enc:v1:/);
    const everything = JSON.stringify(await selectRows(t.db, sql`select * from api_definitions`));
    expect(everything).not.toContain('pasted-real-key-0001');

    const [source] = await sources();
    expect(source.variables).toEqual(
      expect.arrayContaining([{ name: 'accessToken', value: '***', secret: true }]),
    );
    expect(JSON.stringify(source)).not.toContain('collection-token-value-0001');
  });

  it('refuses a URL that is already imported', async () => {
    await owner
      .post('/api/imports')
      .send({ url: `${base}/v3.yaml` })
      .expect(201);
    const again = await owner
      .post('/api/imports')
      .send({ url: `${base}/v3.yaml` })
      .expect(409);
    expect(again.body.error.message).toMatch(/already imported as "Petstore \(OpenAPI 3\)"/);
  });

  it('discovers one definition or the definitions a page lists', async () => {
    const one = await owner
      .post('/api/imports/discover')
      .send({ url: `${base}/v3.yaml` })
      .expect(200);
    expect(one.body).toEqual({
      kind: 'definition',
      type: 'openapi',
      title: 'Petstore (OpenAPI 3)',
      specVersion: 'OpenAPI 3.0',
      apiCount: 5,
    });
    const many = await owner
      .post('/api/imports/discover')
      .send({ url: `${base}/swagger-config` })
      .expect(200);
    expect(many.body).toEqual({
      kind: 'groups',
      groups: [{ name: 'public', url: `${base}/v3.yaml` }],
      primaryName: 'public',
    });
    expect(await sources()).toEqual([]);
  });

  it('deleting a source deletes its endpoints', async () => {
    const { body } = await owner.post('/api/imports').send({ content: V2 }).expect(201);
    await owner.delete(`/api/sources/${body.sourceId}`).expect(200);
    expect(await sources()).toEqual([]);
    expect(await selectRows(t.db, sql`select id from api_definitions`)).toEqual([]);
    await owner.delete(`/api/sources/${body.sourceId}`).expect(404);
  });

  it('viewers can list sources but not import', async () => {
    const { list } = await workspacesOf(owner);
    const team = await owner.post('/api/workspaces').send({ name: 'Team' }).expect(201);
    const viewer = await invitePerson(t, owner, 'vera', {
      workspaceId: team.body.id,
      role: 'viewer',
    });
    expect(list.length).toBe(1);
    await viewer.agent.get('/api/sources').set('x-runvey-workspace', team.body.id).expect(200);
    await viewer.agent
      .post('/api/imports')
      .set('x-runvey-workspace', team.body.id)
      .send({ content: V2 })
      .expect(403);
  });
});
