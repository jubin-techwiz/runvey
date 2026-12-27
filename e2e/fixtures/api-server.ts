import http from 'node:http';
import type { AddressInfo } from 'node:net';

// A tiny API for the journey to import and try: an OpenAPI 3.1 definition of a pet store at
// /openapi.json, and the endpoints it describes.

const PETS = [
  { id: 1, name: 'Rex', tag: 'dog' },
  { id: 2, name: 'Tom', tag: 'cat' },
];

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

export async function startApiServer(): Promise<{ url: string; close: () => Promise<void> }> {
  let base = '';
  const server = http.createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (req.method === 'GET' && path === '/openapi.json') return json(res, 200, definition(base));
    if (req.method === 'GET' && path === '/pets') return json(res, 200, PETS);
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
