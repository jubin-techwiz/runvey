import type request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AuthTestApp, makeAuthApp, setUpOwner } from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;

// An API with one endpoint. Without a host it has no URL of its own; a server variable becomes one
// of its values.
const spec = (title: string, opts: { host?: string; serverVar?: string } = {}) => {
  const servers = opts.serverVar
    ? `servers: [ { url: 'https://{${opts.serverVar}}.${opts.host}', variables: { ${opts.serverVar}: { default: eu } } } ]\n`
    : opts.host
      ? `servers: [ { url: 'https://${opts.host}' } ]\n`
      : '';
  return `openapi: 3.0.3
info: { title: ${title}, version: '1' }
${servers}paths:
  /ping:
    get: { responses: { '200': { description: ok } } }
`;
};

describe('environment check', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let n = 0;
  beforeEach(async () => {
    t = await makeAuthApp();
    owner = (await setUpOwner(t)).agent;
  });
  afterEach(() => t.db.close());

  // Imports an API and returns its source and its one endpoint.
  const importApi = async (title: string, opts: { host?: string; serverVar?: string } = {}) => {
    const sourceId = (
      await owner
        .post('/api/imports')
        .send({ content: spec(title, opts) })
        .expect(201)
    ).body.sourceId as string;
    const apis = (await owner.get('/api/apis').query({ sourceId }).expect(200)).body.apis as {
      id: string;
    }[];
    return { sourceId, apiId: apis[0]?.id as string };
  };
  const testCase = async (apiId: string | null, url: string) =>
    (
      await owner
        .post('/api/test-cases')
        .send({ name: `Case ${++n}`, apiId, request: { method: 'GET', url } })
        .expect(201)
    ).body.id as string;
  const apiStep = (apiId: string | null, url: string, extracts: object[] = []) => ({
    id: `s${++n}`,
    name: `Step ${n}`,
    type: 'api',
    apiId,
    request: { method: 'GET', url },
    extracts,
  });
  const workflow = async (
    name: string,
    steps: object[],
    variables: { name: string; value: string }[] = [],
  ) =>
    (await owner.post('/api/workflows').send({ name, steps, variables }).expect(201)).body
      .id as string;
  const suite = async (members: { kind: string; id: string }[]) =>
    (
      await owner
        .post('/api/suites')
        .send({ name: `Suite ${++n}`, members })
        .expect(201)
    ).body.id as string;
  const environment = async (body: object) =>
    (
      await owner
        .post('/api/environments')
        .send({ name: 'QA', ...body })
        .expect(201)
    ).body.id as string;
  const check = async (envId: string, kind: string, id: string, inputs?: string) =>
    (
      await owner
        .get(`/api/environments/${envId}/check`)
        .query({ kind, id, ...(inputs ? { inputs } : {}) })
        .expect(200)
    ).body.gaps as unknown[];

  it('an API with no URL', async () => {
    const pets = await importApi('Pets');
    const s = await suite([
      { kind: 'test-case', id: await testCase(pets.apiId, '/ping') },
      { kind: 'test-case', id: await testCase(pets.apiId, '/ping?x=1') },
    ]);
    const qa = await environment({});
    expect(await check(qa, 'suite', s)).toEqual([{ kind: 'api', apiName: 'Pets', uses: 2 }]);
    // A full URL needs no base.
    const full = await testCase(pets.apiId, 'https://pets.example.test/ping');
    expect(await check(qa, 'test-case', full)).toEqual([]);
  });

  it('two APIs on one fallback', async () => {
    const pets = await importApi('Pets', { host: 'pets.example.test' });
    const orders = await importApi('Orders', { host: 'orders.example.test' });
    const flow = await workflow('Checkout', [
      apiStep(pets.apiId, '/ping'),
      apiStep(orders.apiId, '/ping'),
      apiStep(orders.apiId, '/ping'),
    ]);
    const qa = await environment({ baseUrl: 'https://api.qa.example.test' });
    expect(await check(qa, 'workflow', flow)).toEqual([
      { kind: 'shared-fallback', apiNames: ['Orders', 'Pets'], uses: 3 },
    ]);
    await owner
      .patch(`/api/environments/${qa}`)
      .send({ apis: [{ sourceId: orders.sourceId, baseUrl: 'https://orders.qa.example.test' }] })
      .expect(200);
    expect(await check(qa, 'workflow', flow)).toEqual([]);
  });

  it("names the target defines aren't gaps", async () => {
    const pets = await importApi('Pets', { host: 'pets.example.test', serverVar: 'region' });
    const flow = await workflow(
      'Orders flow',
      [
        apiStep(pets.apiId, '/login', [{ variable: 'token', jsonPath: '$.token' }]),
        apiStep(pets.apiId, '/orders/{{token}}/{{orderId}}/{{region}}/{{given}}/{{$uuid}}'),
        apiStep(null, 'https://{{nope}}.example.test/{{nope}}'),
        {
          id: 'b1',
          name: 'Open',
          type: 'browser',
          browser: { actions: [{ type: 'navigate', url: '{{missing}}/home' }], extracts: [] },
        },
      ],
      [{ name: 'orderId', value: '7' }],
    );
    const qa = await environment({ baseUrl: 'https://api.qa.example.test' });
    expect(await check(qa, 'workflow', flow, 'given')).toEqual([
      { kind: 'name', name: 'missing', uses: 1 },
      { kind: 'name', name: 'nope', uses: 2 },
    ]);
  });

  it('a workflow variable hiding a web app', async () => {
    const flow = await workflow(
      'Shop flow',
      [
        {
          id: 'b1',
          name: 'Open',
          type: 'browser',
          browser: {
            actions: [{ type: 'navigate', url: '{{shop}}/home' }],
            extracts: [{ variable: 'Admin', source: 'url' }],
          },
        },
      ],
      [{ name: 'shop', value: 'https://elsewhere.example.test' }],
    );
    const qa = await environment({
      webApps: [
        { name: 'shop', url: 'https://shop.qa.example.test' },
        { name: 'admin', url: 'https://admin.qa.example.test' },
      ],
    });
    expect(await check(qa, 'workflow', flow)).toEqual([
      { kind: 'hidden-web-app', name: 'admin', by: 'Shop flow' },
      { kind: 'hidden-web-app', name: 'shop', by: 'Shop flow' },
    ]);
  });

  it('nested workflows count once and never loop', async () => {
    const pets = await importApi('Pets');
    const b = await workflow('B', [apiStep(pets.apiId, '/ping')]);
    const a = await workflow('A', [
      apiStep(pets.apiId, '/ping'),
      { id: 'call-b', name: 'Call B', type: 'workflow', workflowId: b },
    ]);
    const bSteps = [
      apiStep(pets.apiId, '/ping'),
      { id: 'call-a', name: 'Call A', type: 'workflow', workflowId: a },
    ];
    await owner.patch(`/api/workflows/${b}`).send({ steps: bSteps }).expect(200);
    const s = await suite([
      { kind: 'workflow', id: a },
      { kind: 'workflow', id: b },
    ]);
    const qa = await environment({});
    expect(await check(qa, 'suite', s)).toEqual([{ kind: 'api', apiName: 'Pets', uses: 2 }]);
  });

  it('with no environment only API gaps apply', async () => {
    const pets = await importApi('Pets');
    const orders = await importApi('Orders', { host: 'orders.example.test' });
    const flow = await workflow('Flow', [
      apiStep(pets.apiId, '/ping'),
      apiStep(orders.apiId, '/ping/{{nope}}'),
    ]);
    expect(await check('none', 'workflow', flow)).toEqual([
      { kind: 'api', apiName: 'Pets', uses: 1 },
    ]);
  });

  it('an unknown target or environment is 404, and bad input is 400', async () => {
    const qa = await environment({});
    await owner
      .get(`/api/environments/${qa}/check`)
      .query({ kind: 'suite', id: 'nope' })
      .expect(404);
    const flow = await workflow('Flow', []);
    await owner
      .get('/api/environments/nope/check')
      .query({ kind: 'workflow', id: flow })
      .expect(404);
    await owner.get(`/api/environments/${qa}/check`).query({ kind: 'thing', id: flow }).expect(400);
  });
});
