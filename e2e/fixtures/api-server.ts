import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { echoUpload } from '../../apps/server/test/fixtures/upload-echo.ts';
import { PAGES } from '../../apps/server/test/fixtures/web-app.ts';

// A tiny API for the journeys to import, try and test: an OpenAPI 3.1 definition of a pet
// store at /openapi.json, and the endpoints it describes. Pets added with POST /pets are kept
// in memory for the run, after the two the list starts with. GET /slow (not in the definition)
// answers after 3 s, for runs that need to be in flight. The browser-test pages are served too
// (see web-app.ts): /sign-in posts to /api/session, then goes to /welcome. POST /upload answers
// what a multipart request carried (see upload-echo.ts).

type Pet = { id: number; name: string; tag?: string };
const PETS: Pet[] = [
  { id: 1, name: 'Rex', tag: 'dog' },
  { id: 2, name: 'Tom', tag: 'cat' },
];
const SLOW_MS = 3000;

function definition(base: string) {
  return {
    openapi: '3.1.0',
    info: { title: 'Petstore', version: '1.0.0' },
    servers: [{ url: base }],
    tags: [{ name: 'pets' }],
    paths: {
      '/pets': {
        get: {
          operationId: 'listPets',
          summary: 'List pets',
          tags: ['pets'],
          parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer' } }],
          responses: { '200': { description: 'The pets' } },
        },
        post: {
          operationId: 'createPet',
          summary: 'Add a pet',
          tags: ['pets'],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { type: 'object' }, example: { name: 'Bo' } },
            },
          },
          responses: { '201': { description: 'Added' } },
        },
      },
      '/pets/{petId}': {
        get: {
          operationId: 'getPet',
          summary: 'Get a pet',
          tags: ['pets'],
          parameters: [{ name: 'petId', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { '200': { description: 'The pet' }, '404': { description: 'No such pet' } },
        },
      },
    },
  };
}

const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function addPet(req: http.IncomingMessage, res: http.ServerResponse) {
  const body = await readJson(req);
  const name = (body as { name?: unknown } | null)?.name;
  if (typeof name !== 'string' || !name) return json(res, 400, { message: 'A pet needs a name' });
  const pet = { id: Math.max(...PETS.map((p) => p.id)) + 1, name };
  PETS.push(pet);
  json(res, 201, { id: pet.id });
}

export async function startApiServer(): Promise<{ url: string; close: () => Promise<void> }> {
  let base = '';
  const server = http.createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (req.method === 'GET' && path === '/openapi.json') return json(res, 200, definition(base));
    if (req.method === 'GET' && path === '/pets') return json(res, 200, PETS);
    if (req.method === 'POST' && path === '/pets') return void addPet(req, res);
    if (req.method === 'GET' && path === '/slow') {
      const timer = setTimeout(() => json(res, 200, { slow: true }), SLOW_MS);
      res.on('close', () => clearTimeout(timer));
      return;
    }
    if (req.method === 'POST' && path === '/upload') return void echoUpload(req, res);
    if (req.method === 'POST' && path === '/api/session') return json(res, 200, { ok: true });
    const html = req.method === 'GET' ? PAGES[path] : undefined;
    if (html !== undefined) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    const one = /^\/pets\/(\d+)$/.exec(path);
    if (req.method === 'GET' && one) {
      const pet = PETS.find((p) => p.id === Number(one[1]));
      return pet ? json(res, 200, pet) : json(res, 404, { message: 'No such pet' });
    }
    json(res, 404, { message: 'Not found' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: base,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

// A second service on its own port, for the service-environments journey: GET /orders answers
// two orders. Its definition names no server, so only an environment can say where it is.
export const ORDERS_DEFINITION = JSON.stringify({
  openapi: '3.1.0',
  info: { title: 'Orders', version: '1.0.0' },
  paths: {
    '/orders': {
      get: {
        operationId: 'listOrders',
        summary: 'List orders',
        responses: { '200': { description: 'The orders' } },
      },
    },
  },
});

export async function startOrdersServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (req.method === 'GET' && path === '/orders')
      return json(res, 200, [
        { id: 'A-10482', total: 12 },
        { id: 'A-10483', total: 30 },
      ]);
    json(res, 404, { message: 'Not found' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
