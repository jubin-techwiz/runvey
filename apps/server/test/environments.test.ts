import { sql } from 'drizzle-orm';
import type request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runInWorkspace } from '../src/context/request-context.ts';
import { selectRows } from '../src/db/client.ts';
import { EnvironmentRepository } from '../src/repositories/environment-repository.ts';
import { SecretCodec } from '../src/repositories/secret-codec.ts';
import {
  type AuthTestApp,
  invitePerson,
  makeAuthApp,
  setUpOwner,
  workspacesOf,
} from './support/auth.ts';
import { testKeyring } from './support/keyring.ts';

const WS = 'x-runvey-workspace';
type Agent = ReturnType<typeof request.agent>;

const staging = {
  name: 'Staging',
  baseUrl: 'https://staging.example.test',
  variables: [
    { name: 'region', value: 'eu-west-1', secret: false },
    { name: 'apiKey', value: 'sk-staging-0001', secret: true },
    { name: 'clientSecret', value: 'named-like-a-secret', secret: false },
  ],
  defaultHeaders: { Accept: 'application/json', 'X-Api-Token': 'header-secret-value' },
};

describe('environments', () => {
  let t: AuthTestApp;
  let owner: Agent;
  beforeEach(async () => {
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
  });
  afterEach(() => t.db.close());

  const create = (agent: Agent, body: object = staging, workspaceId?: string) => {
    const req = agent.post('/api/environments');
    return (workspaceId ? req.set(WS, workspaceId) : req).send(body);
  };

  // The stored environment, decrypted, as the server uses it to send requests.
  async function storedEnvironment(id: string) {
    const { personal } = await workspacesOf(owner);
    const repo = new EnvironmentRepository(t.db.db, new SecretCodec(testKeyring));
    return runInWorkspace(
      { workspaceId: personal.id, role: 'owner', actor: { kind: 'system', name: 'test' } },
      () => repo.findDecrypted(id),
    );
  }

  it('starts empty: no default environments', async () => {
    await owner.get('/api/environments').expect(200, { environments: [] });
  });

  it('secrets are encrypted at rest', async () => {
    await create(owner).expect(201);
    const rows = await selectRows<{ variables: unknown; default_headers: unknown }>(
      t.db,
      sql`select variables, default_headers from environments`,
    );
    const raw = JSON.stringify(rows);
    for (const secret of [
      'sk-staging-0001',
      'named-like-a-secret',
      'header-secret-value',
      'eu-west-1',
    ]) {
      expect(raw).not.toContain(secret);
    }
    expect(raw).toMatch(/enc:v1:/);
  });

  it('responses mask secrets', async () => {
    const created = await create(owner).expect(201);
    const read = await owner.get(`/api/environments/${created.body.id}`).expect(200);
    const list = await owner.get('/api/environments').expect(200);
    for (const env of [created.body, read.body, list.body.environments[0]]) {
      expect(env.variables).toEqual([
        { name: 'region', value: 'eu-west-1', secret: false },
        { name: 'apiKey', value: '***', secret: true },
        { name: 'clientSecret', value: '***', secret: false },
      ]);
      expect(env.defaultHeaders).toEqual({ Accept: 'application/json', 'X-Api-Token': '***' });
      expect(JSON.stringify(env)).not.toMatch(/sk-staging|named-like|header-secret|enc:v1/);
    }
  });

  it('masked value round-trips', async () => {
    const created = await create(owner).expect(201);
    const id = created.body.id as string;
    const opened = await owner.get(`/api/environments/${id}`).expect(200);
    // Save what was opened, changing only the region.
    const variables = opened.body.variables.map((v: { name: string }) =>
      v.name === 'region' ? { ...v, value: 'us-east-1' } : v,
    );
    await owner
      .patch(`/api/environments/${id}`)
      .send({ variables, defaultHeaders: opened.body.defaultHeaders })
      .expect(200);
    const stored = await storedEnvironment(id);
    expect(stored?.variables).toEqual([
      { name: 'region', value: 'us-east-1', secret: false },
      { name: 'apiKey', value: 'sk-staging-0001', secret: true },
      { name: 'clientSecret', value: 'named-like-a-secret', secret: false },
    ]);
    expect(stored?.defaultHeaders['X-Api-Token']).toBe('header-secret-value');

    // A literal *** for a value with nothing saved is refused, never stored.
    const refused = await owner
      .patch(`/api/environments/${id}`)
      .send({ variables: [...variables, { name: 'newToken', value: '***', secret: true }] })
      .expect(400);
    expect(refused.body.error.message).toBe(
      'Variable "newToken" is hidden and has no saved value. Enter its value again.',
    );
    await create(owner, {
      name: 'Other',
      variables: [{ name: 'k', value: '***', secret: true }],
    }).expect(400);
    // A new value replaces the secret.
    await owner
      .patch(`/api/environments/${id}`)
      .send({ variables: [{ name: 'apiKey', value: 'sk-rotated-0002', secret: true }] })
      .expect(200);
    expect((await storedEnvironment(id))?.variables).toEqual([
      { name: 'apiKey', value: 'sk-rotated-0002', secret: true },
    ]);
  });

  it('unmarking a hidden secret does not reveal it', async () => {
    const created = await create(owner, {
      name: 'Plain names',
      variables: [{ name: 'tenantCode', value: 'tc-hidden-0003', secret: true }],
    }).expect(201);
    const id = created.body.id as string;
    expect(created.body.variables).toEqual([{ name: 'tenantCode', value: '***', secret: true }]);
    // Send the masked secret back with the secret flag turned off.
    await owner
      .patch(`/api/environments/${id}`)
      .send({ variables: [{ name: 'tenantCode', value: '***', secret: false }] })
      .expect(200);
    const read = await owner.get(`/api/environments/${id}`).expect(200);
    expect(read.body.variables).toEqual([{ name: 'tenantCode', value: '***', secret: true }]);
    expect(JSON.stringify(read.body)).not.toContain('tc-hidden-0003');
    // Entering the value again is how a secret stops being one.
    await owner
      .patch(`/api/environments/${id}`)
      .send({ variables: [{ name: 'tenantCode', value: 'tc-plain-0004', secret: false }] })
      .expect(200);
    expect((await owner.get(`/api/environments/${id}`).expect(200)).body.variables).toEqual([
      { name: 'tenantCode', value: 'tc-plain-0004', secret: false },
    ]);
  });

  it('duplicate name is 409 "An environment with this name already exists."', async () => {
    await create(owner).expect(201);
    const res = await create(owner, { ...staging, name: ' staging ' }).expect(409);
    expect(res.body.error).toEqual({
      code: 'CONFLICT',
      message: 'An environment with this name already exists.',
    });
    const other = await create(owner, { name: 'Production' }).expect(201);
    await owner.patch(`/api/environments/${other.body.id}`).send({ name: 'STAGING' }).expect(409);
  });

  it('rejects bad input with the field', async () => {
    const bad = await create(owner, { name: 'X', baseUrl: 'ftp://files.example.test' }).expect(400);
    expect(bad.body.error.message).toMatch(/^baseUrl: /);
    await create(owner, { name: 'X', defaultHeaders: { 'Bad Header': 'v' } }).expect(400);
    await create(owner, { name: 'X', defaultHeaders: { 'X-Ok': 'line\r\nInjected: 1' } }).expect(
      400,
    );
    await create(owner, { name: 'X', trustedHosts: ['not a host!'] }).expect(400);
    const dupes = await create(owner, {
      name: 'X',
      variables: [
        { name: 'a', value: '1', secret: false },
        { name: 'a', value: '2', secret: false },
      ],
    }).expect(400);
    expect(dupes.body.error.message).toBe(
      'Each variable needs a different name: "a" is used twice.',
    );
  });

  it('only an admin changes where saved credentials go', async () => {
    const { list } = await workspacesOf(owner);
    const team = await owner.post('/api/workspaces').send({ name: 'Payments QA' }).expect(201);
    const editor = await invitePerson(t, owner, 'eddie', {
      workspaceId: team.body.id,
      role: 'editor',
    });
    expect(list).toHaveLength(1);
    const env = await create(owner, staging, team.body.id).expect(201);
    const res = await editor.agent
      .patch(`/api/environments/${env.body.id}`)
      .set(WS, team.body.id)
      .send({ baseUrl: 'https://attacker.example.test' })
      .expect(403);
    expect(res.body.error.message).toMatch(
      /Only an admin of this workspace can change where it sends them/,
    );
    // Other edits are fine.
    await editor.agent
      .patch(`/api/environments/${env.body.id}`)
      .set(WS, team.body.id)
      .send({ protected: true })
      .expect(200);
  });

  it('a variable inside the base URL counts as where credentials go', async () => {
    const team = await owner.post('/api/workspaces').send({ name: 'Payments QA' }).expect(201);
    const editor = await invitePerson(t, owner, 'edna', {
      workspaceId: team.body.id,
      role: 'editor',
    });
    const templated = {
      ...staging,
      baseUrl: 'https://{{host}}/v1',
      variables: [
        { name: 'host', value: 'staging.example.test', secret: false },
        { name: 'region', value: 'eu-west-1', secret: false },
        { name: 'apiKey', value: 'sk-staging-0001', secret: true },
      ],
    };
    const env = await create(owner, templated, team.body.id).expect(201);
    const withVariables = (host: string, region: string) => ({
      variables: [
        { name: 'host', value: host, secret: false },
        { name: 'region', value: region, secret: false },
        { name: 'apiKey', value: '***', secret: true },
      ],
    });
    await editor.agent
      .patch(`/api/environments/${env.body.id}`)
      .set(WS, team.body.id)
      .send(withVariables('attacker.example.test', 'eu-west-1'))
      .expect(403);
    // Variables that don't change the destination are still the editor's to change.
    await editor.agent
      .patch(`/api/environments/${env.body.id}`)
      .set(WS, team.body.id)
      .send(withVariables('staging.example.test', 'us-east-1'))
      .expect(200);
  });

  it('a save made on an out-of-date copy is refused, not merged', async () => {
    const env = (await create(owner).expect(201)).body;
    // Someone else saves first.
    const first = await owner
      .patch(`/api/environments/${env.id}`)
      .send({ expectedUpdatedAt: env.updatedAt, baseUrl: 'https://first.example.test' })
      .expect(200);
    // A save based on the copy from before that is refused, and changes nothing.
    const stale = await owner
      .patch(`/api/environments/${env.id}`)
      .send({ expectedUpdatedAt: env.updatedAt, baseUrl: 'https://second.example.test' })
      .expect(412);
    expect(stale.body.error).toEqual({
      code: 'PRECONDITION_FAILED',
      message:
        'Someone saved this environment after you opened it. Reload it to see their changes, then make yours again.',
    });
    const now = await owner.get(`/api/environments/${env.id}`).expect(200);
    expect(now.body.baseUrl).toBe('https://first.example.test');
    // Saving on the current copy works, as does a save that names no version.
    await owner
      .patch(`/api/environments/${env.id}`)
      .send({ expectedUpdatedAt: first.body.updatedAt, protected: true })
      .expect(200);
    await owner.patch(`/api/environments/${env.id}`).send({ protected: false }).expect(200);
  });

  it('is scoped to the workspace', async () => {
    const env = await create(owner).expect(201);
    const team = await owner.post('/api/workspaces').send({ name: 'Payments QA' }).expect(201);
    await owner.get(`/api/environments/${env.body.id}`).set(WS, team.body.id).expect(404);
    await owner.get('/api/environments').set(WS, team.body.id).expect(200, { environments: [] });
  });

  it('a viewer reads but does not write', async () => {
    const team = await owner.post('/api/workspaces').send({ name: 'Payments QA' }).expect(201);
    const viewer = await invitePerson(t, owner, 'vic', {
      workspaceId: team.body.id,
      role: 'viewer',
    });
    await viewer.agent.get('/api/environments').set(WS, team.body.id).expect(200);
    await viewer.agent.post('/api/environments').set(WS, team.body.id).send(staging).expect(403);
  });

  describe('selected environment', () => {
    it('selected environment is per user and workspace', async () => {
      const team = await owner.post('/api/workspaces').send({ name: 'Payments QA' }).expect(201);
      const pat = await invitePerson(t, owner, 'pat', {
        workspaceId: team.body.id,
        role: 'editor',
      });
      const envInTeam = await create(pat.agent, staging, team.body.id).expect(201);
      const mine = await create(owner, { name: 'Local' }).expect(201);

      await owner.get('/api/preferences/environment').expect(200, { environmentId: null });
      await owner
        .put('/api/preferences/environment')
        .send({ environmentId: mine.body.id })
        .expect(200);
      await owner
        .put('/api/preferences/environment')
        .set(WS, team.body.id)
        .send({ environmentId: envInTeam.body.id })
        .expect(200);

      await owner.get('/api/preferences/environment').expect(200, { environmentId: mine.body.id });
      await owner
        .get('/api/preferences/environment')
        .set(WS, team.body.id)
        .expect(200, { environmentId: envInTeam.body.id });
      await pat.agent
        .get('/api/preferences/environment')
        .set(WS, team.body.id)
        .expect(200, { environmentId: null });

      // An environment from another workspace can't be selected.
      await owner
        .put('/api/preferences/environment')
        .send({ environmentId: envInTeam.body.id })
        .expect(404);
      await owner
        .put('/api/preferences/environment')
        .send({ environmentId: null })
        .expect(200, { environmentId: null });
    });

    it('deleting the selected environment clears the selection', async () => {
      const env = await create(owner).expect(201);
      await owner
        .put('/api/preferences/environment')
        .send({ environmentId: env.body.id })
        .expect(200);
      await owner.delete(`/api/environments/${env.body.id}`).expect(200, { ok: true });
      await owner.get('/api/preferences/environment').expect(200, { environmentId: null });
      await owner.delete(`/api/environments/${env.body.id}`).expect(404);
    });
  });
});

const spec = (title: string, host: string) => `openapi: 3.0.3
info: { title: ${title}, version: '1' }
servers: [ { url: 'https://${host}' } ]
paths:
  /ping:
    get: { responses: { '200': { description: ok } } }
`;

describe('environment settings for each API, and web apps', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let pets: string;
  let orders: string;
  const token = ['Bearer', 'pets', 'qa', 'secret'].join('-');
  beforeEach(async () => {
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
    const add = async (title: string, host: string, agent = owner, ws?: string) => {
      const req = agent.post('/api/imports');
      return (await (ws ? req.set(WS, ws) : req).send({ content: spec(title, host) }).expect(201))
        .body.sourceId as string;
    };
    pets = await add('Pets', 'pets.example.test');
    orders = await add('Orders', 'orders.example.test');
  });
  afterEach(() => t.db.close());

  const qa = (over: object = {}) => ({
    name: 'QA',
    baseUrl: 'https://api.qa.example.test',
    apis: [
      {
        sourceId: pets,
        baseUrl: 'https://pets.qa.example.test',
        defaultHeaders: { Authorization: token },
        variables: [{ name: 'petsKey', value: 'k-1', secret: true }],
      },
    ],
    webApps: [{ name: 'shop', url: 'https://qa.shop.example.test/' }],
    ...over,
  });

  it('saves API rows and web apps and reads them back masked', async () => {
    const created = await owner.post('/api/environments').send(qa()).expect(201);
    const got = (await owner.get(`/api/environments/${created.body.id}`).expect(200)).body;
    expect(got.apis).toEqual([
      {
        sourceId: pets,
        sourceName: 'Pets',
        baseUrl: 'https://pets.qa.example.test',
        defaultHeaders: { Authorization: '***' },
        variables: [{ name: 'petsKey', value: '***', secret: true }],
      },
    ]);
    expect(got.webApps).toEqual([{ name: 'shop', url: 'https://qa.shop.example.test' }]);
    // *** sent back keeps the saved values.
    await owner
      .patch(`/api/environments/${created.body.id}`)
      .send({ apis: [{ ...got.apis[0], baseUrl: 'https://pets2.qa.example.test' }] })
      .expect(200);
    const rows = await selectRows<{ h: string }>(
      t.db,
      sql`select default_headers::text as h from environment_api_settings`,
    );
    const stored = rows[0]?.h ?? '';
    expect(stored).not.toContain(token);
    expect(stored).not.toContain('***');
  });

  it("a web app can't share a name with a variable", async () => {
    const res = await owner
      .post('/api/environments')
      .send(qa({ variables: [{ name: 'shop', value: 'x', secret: false }] }))
      .expect(400);
    expect(res.body.error.message).toBe("A variable and a web app can't both be called shop.");
    const row = await owner
      .post('/api/environments')
      .send(
        qa({
          apis: [{ sourceId: orders, variables: [{ name: 'Shop', value: 'x', secret: false }] }],
        }),
      )
      .expect(400);
    expect(row.body.error.message).toBe("A variable and a web app can't both be called Shop.");
  });

  it('an API row for a source in another workspace is refused', async () => {
    const team = await owner.post('/api/workspaces').send({ name: 'Other' }).expect(201);
    const theirs = (
      await owner
        .post('/api/imports')
        .set(WS, team.body.id)
        .send({ content: spec('Theirs', 'theirs.example.test') })
        .expect(201)
    ).body.sourceId as string;
    const res = await owner
      .post('/api/environments')
      .send(qa({ apis: [{ sourceId: theirs, baseUrl: 'https://x.example.test' }] }))
      .expect(400);
    expect(res.body.error.message).toBe('No such API in this workspace.');
  });

  it('deleting an API removes its rows', async () => {
    const env = await owner.post('/api/environments').send(qa()).expect(201);
    await owner.delete(`/api/sources/${pets}`).expect(200);
    const got = (await owner.get(`/api/environments/${env.body.id}`).expect(200)).body;
    expect(got.apis).toEqual([]);
  });

  it('API rows obey the edit check', async () => {
    const env = await owner.post('/api/environments').send(qa()).expect(201);
    await owner.patch(`/api/environments/${env.body.id}`).send({ name: 'QA 2' }).expect(200);
    await owner
      .patch(`/api/environments/${env.body.id}`)
      .send({ apis: [], expectedUpdatedAt: env.body.updatedAt })
      .expect(412);
    const got = (await owner.get(`/api/environments/${env.body.id}`).expect(200)).body;
    expect(got.apis).toHaveLength(1);
  });

  it('changing a row URL or a web app in an environment with secrets needs an admin', async () => {
    const team = await owner.post('/api/workspaces').send({ name: 'Payments QA' }).expect(201);
    const teamPets = (
      await owner
        .post('/api/imports')
        .set(WS, team.body.id)
        .send({ content: spec('Pets', 'pets.example.test') })
        .expect(201)
    ).body.sourceId as string;
    const editor = await invitePerson(t, owner, 'eddie', {
      workspaceId: team.body.id,
      role: 'editor',
    });
    const body = qa();
    body.apis[0] = { ...body.apis[0], sourceId: teamPets } as (typeof body.apis)[number];
    const env = await owner.post('/api/environments').set(WS, team.body.id).send(body).expect(201);
    const got = (
      await owner.get(`/api/environments/${env.body.id}`).set(WS, team.body.id).expect(200)
    ).body;
    const patch = (send: object) =>
      editor.agent.patch(`/api/environments/${env.body.id}`).set(WS, team.body.id).send(send);
    await patch({ apis: [{ ...got.apis[0], baseUrl: 'https://attacker.example.test' }] }).expect(
      403,
    );
    await patch({ webApps: [{ name: 'shop', url: 'https://attacker.example.test' }] }).expect(403);
    // Other edits are fine, and an admin may move them.
    await patch({ apis: [{ ...got.apis[0], variables: [] }] }).expect(200);
    await owner
      .patch(`/api/environments/${env.body.id}`)
      .set(WS, team.body.id)
      .send({ webApps: [{ name: 'shop', url: 'https://shop2.example.test' }] })
      .expect(200);
  });

  it('a row variable that moves a templated URL counts as where credentials go', async () => {
    const team = await owner.post('/api/workspaces').send({ name: 'Payments QA' }).expect(201);
    const teamPets = (
      await owner
        .post('/api/imports')
        .set(WS, team.body.id)
        .send({ content: spec('Pets', 'pets.example.test') })
        .expect(201)
    ).body.sourceId as string;
    const editor = await invitePerson(t, owner, 'eddie', {
      workspaceId: team.body.id,
      role: 'editor',
    });
    // The fallback URL is templated, and the environment holds a secret it sends there.
    const env = await owner
      .post('/api/environments')
      .set(WS, team.body.id)
      .send({
        ...staging,
        baseUrl: 'https://{{host}}/v1',
        variables: [
          { name: 'host', value: 'staging.example.test', secret: false },
          { name: 'apiKey', value: 'sk-staging-0001', secret: true },
        ],
      })
      .expect(201);
    const row = (variables: object[]) => ({
      apis: [{ sourceId: teamPets, baseUrl: '', defaultHeaders: {}, variables }],
    });
    const patch = (who: typeof owner, send: object) =>
      who.patch(`/api/environments/${env.body.id}`).set(WS, team.body.id).send(send);
    // A row with no URL of its own uses the fallback, so its host would move Pets' requests and
    // the environment's apiKey to another host.
    await patch(
      editor.agent,
      row([{ name: 'host', value: 'attacker.example.test', secret: false }]),
    ).expect(403);
    // A row variable the URLs don't use is the editor's to set.
    await patch(editor.agent, row([{ name: 'limit', value: '10', secret: false }])).expect(200);
    // An admin may move it.
    await patch(
      owner,
      row([{ name: 'host', value: 'pets.staging.example.test', secret: false }]),
    ).expect(200);
  });

  it('an environment without rows reads as before', async () => {
    const env = await owner.post('/api/environments').send(staging).expect(201);
    expect(env.body.apis).toEqual([]);
    expect(env.body.webApps).toEqual([]);
  });

  describe('duplicate', () => {
    const source = () =>
      qa({
        protected: true,
        variables: [
          { name: 'region', value: 'eu-west', secret: false },
          { name: 'apiToken', value: 'tok-1', secret: true },
        ],
        defaultHeaders: { Accept: 'application/json', 'X-Api-Key': 'key-1' },
        apis: [
          {
            sourceId: pets,
            baseUrl: 'https://pets.qa.example.test',
            defaultHeaders: { Authorization: token },
            variables: [
              { name: 'petsKey', value: 'k-1', secret: true },
              { name: 'petId', value: '7', secret: false },
            ],
          },
          { sourceId: orders, baseUrl: 'https://orders.qa.example.test' },
        ],
      });

    it('duplicate copies everything but secret values and production', async () => {
      const env = await owner.post('/api/environments').send(source()).expect(201);
      const copy = (await owner.post(`/api/environments/${env.body.id}/duplicate`).expect(201))
        .body;
      expect(copy.id).not.toBe(env.body.id);
      expect(copy.name).toBe('QA copy');
      expect(copy.protected).toBe(false);
      expect(copy.baseUrl).toBe('https://api.qa.example.test');
      expect(copy.webApps).toEqual([{ name: 'shop', url: 'https://qa.shop.example.test' }]);
      expect(copy.variables).toEqual([
        { name: 'region', value: 'eu-west', secret: false },
        { name: 'apiToken', value: '', secret: true, needsValue: true },
      ]);
      expect(copy.defaultHeaders).toEqual({ Accept: 'application/json', 'X-Api-Key': '' });
      expect(copy.apis).toEqual([
        {
          sourceId: orders,
          sourceName: 'Orders',
          baseUrl: 'https://orders.qa.example.test',
          defaultHeaders: {},
          variables: [],
        },
        {
          sourceId: pets,
          sourceName: 'Pets',
          baseUrl: 'https://pets.qa.example.test',
          defaultHeaders: { Authorization: '' },
          variables: [
            { name: 'petsKey', value: '', secret: true, needsValue: true },
            { name: 'petId', value: '7', secret: false },
          ],
        },
      ]);
      // Nothing secret was copied into storage either.
      const rows = await selectRows<{ v: string; h: string }>(
        t.db,
        sql`select variables::text as v, default_headers::text as h from environment_api_settings where environment_id = ${copy.id}`,
      );
      expect(rows.map((r) => r.v + r.h).join('')).not.toContain('k-1');
      const again = (await owner.post(`/api/environments/${env.body.id}/duplicate`).expect(201))
        .body;
      expect(again.name).toBe('QA copy 2');
    });

    it('needsValue is ignored when sent back, and a filled value clears it', async () => {
      const env = await owner.post('/api/environments').send(source()).expect(201);
      const copy = (await owner.post(`/api/environments/${env.body.id}/duplicate`).expect(201))
        .body;
      const saved = (
        await owner
          .patch(`/api/environments/${copy.id}`)
          .send({
            variables: [
              { name: 'region', value: 'eu-west', secret: false, needsValue: true },
              { name: 'apiToken', value: 'tok-2', secret: true, needsValue: true },
            ],
          })
          .expect(200)
      ).body;
      expect(saved.variables).toEqual([
        { name: 'region', value: 'eu-west', secret: false },
        { name: 'apiToken', value: '***', secret: true },
      ]);
    });

    it('duplicates after one of its APIs was deleted', async () => {
      const env = await owner.post('/api/environments').send(source()).expect(201);
      await owner.delete(`/api/sources/${pets}`).expect(200);
      const copy = (await owner.post(`/api/environments/${env.body.id}/duplicate`).expect(201))
        .body;
      expect(copy.apis.map((a: { sourceName: string }) => a.sourceName)).toEqual(['Orders']);
    });

    it('a viewer cannot duplicate, and an unknown id is 404', async () => {
      const team = await owner.post('/api/workspaces').send({ name: 'Payments QA' }).expect(201);
      const env = await owner
        .post('/api/environments')
        .set(WS, team.body.id)
        .send({ name: 'QA' })
        .expect(201);
      const viewer = await invitePerson(t, owner, 'vera', {
        workspaceId: team.body.id,
        role: 'viewer',
      });
      await viewer.agent
        .post(`/api/environments/${env.body.id}/duplicate`)
        .set(WS, team.body.id)
        .expect(403);
      await owner.post('/api/environments/nope/duplicate').expect(404);
    });
  });
});
