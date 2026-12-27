import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectImportFormat, parseDefinitionText } from '../../src/imports/detect-format.ts';
import { parseOpenApi } from '../../src/imports/openapi-import.ts';
import { createRefResolver } from '../../src/imports/ref-resolver.ts';

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/specs/${name}`, import.meta.url), 'utf8');
const ops = (r: ReturnType<typeof parseOpenApi>) =>
  r.definitions.map((d) => `${d.method} ${d.path}`);

describe('OpenAPI import', () => {
  it('imports petstore v2 and v3', async () => {
    const v2 = parseOpenApi(await parseDefinitionText(fixture('petstore-v2.json')), {
      specUrl: 'https://petstore.example.test/v2/swagger.json',
    });
    expect(ops(v2).sort()).toEqual([
      'DELETE /pet/{petId}',
      'GET /pet/{petId}',
      'GET /store/inventory',
      'POST /pet',
      'POST /pet/{petId}/photo',
      'PUT /pet',
    ]);
    expect(v2).toMatchObject({
      name: 'Petstore (Swagger 2.0)',
      specVersion: 'Swagger 2.0',
      detectedBaseUrl: 'https://petstore.example.test/v2',
    });
    const add = v2.definitions.find((d) => d.operationId === 'addPet');
    expect(add?.requestBody).toMatchObject({ required: true, contentType: 'application/json' });
    expect(add?.requestBody?.schema).toMatchObject({
      properties: { category: { properties: { name: { type: 'string' } } } },
    });
    const byId = v2.definitions.find((d) => d.operationId === 'getPetById');
    expect(byId?.parameters).toEqual([
      {
        name: 'petId',
        in: 'path',
        required: true,
        description: null,
        schema: { type: 'integer' },
        example: null,
      },
    ]);
    expect(
      v2.definitions.find((d) => d.operationId === 'uploadPhoto')?.requestBody?.contentType,
    ).toBe('multipart/form-data');
    expect(v2.detectedAuth).toEqual([
      { id: 'api_key', type: 'apiKey', in: 'header', name: 'api_key', description: null },
    ]);

    const v3 = parseOpenApi(await parseDefinitionText(fixture('petstore-v3.yaml')), {});
    expect(ops(v3).sort()).toEqual([
      'GET /health',
      'GET /pets',
      'GET /pets/{petId}',
      'PATCH /pets/{petId}',
      'POST /pets',
    ]);
    expect(v3.specVersion).toBe('OpenAPI 3.0');
    expect(v3.detectedBaseUrl).toBe('https://{{region}}.petstore.example.test/api');
    expect(v3.sourceVariables).toEqual([{ name: 'region', value: 'eu', secret: false }]);
    expect(v3.detectedAuth[0]).toMatchObject({ id: 'bearerAuth', type: 'http-bearer' });
    const show = v3.definitions.find((d) => d.operationId === 'showPetById');
    expect(show?.responses.map((r) => r.status)).toEqual(['200', '404']);
    expect(show?.responses[1]).toMatchObject({
      description: 'Not found',
      contentType: 'application/json',
    });
    expect(v3.definitions.find((d) => d.path === '/health')?.tag).toBe('health');
    expect(
      v3.definitions.find((d) => d.operationId === 'updatePet')?.requestBody?.contentType,
    ).toBe('application/merge-patch+json');
  });

  it('keeps a recursive schema as a reference', async () => {
    const v3 = parseOpenApi(await parseDefinitionText(fixture('petstore-v3.yaml')), {});
    const created = v3.definitions.find((d) => d.operationId === 'createPet');
    expect(created?.requestBody?.schema).toMatchObject({
      properties: { name: { type: 'string' }, parent: { $ref: '#/components/schemas/Pet' } },
    });
    expect(() => JSON.stringify(v3)).not.toThrow();
  });

  it('ref cycle is 422', () => {
    const doc = {
      openapi: '3.1.0',
      info: { title: 'Loop', version: '1' },
      paths: { '/a': { get: { responses: { '200': { $ref: '#/components/responses/A' } } } } },
      components: {
        responses: {
          A: { $ref: '#/components/responses/B' },
          B: { $ref: '#/components/responses/A' },
        },
      },
    };
    expect(() => parseOpenApi(doc, {})).toThrow(
      expect.objectContaining({
        status: 422,
        code: 'INVALID_DEFINITION',
        message: expect.stringMatching(/\$ref cycle/),
      }),
    );
  });

  it('refuses external and dangling references', () => {
    const external = {
      openapi: '3.0.0',
      info: { title: 'X', version: '1' },
      paths: {
        '/a': { get: { responses: { '200': { $ref: 'https://evil.example.test/x.yaml' } } } },
      },
    };
    expect(() => parseOpenApi(external, {})).toThrow(/External references aren't supported/);
    const dangling = {
      ...external,
      paths: { '/a': { get: { responses: { '200': { $ref: '#/nope' } } } } },
    };
    expect(() => parseOpenApi(dangling, {})).toThrow(/Can't find "#\/nope"/);
  });

  it('refuses a reference bomb', () => {
    // Each level refers to the one below ten times: 10^9 nodes if expanded naively.
    const schemas: Record<string, unknown> = { L0: { type: 'string' } };
    for (let i = 1; i <= 9; i++) {
      schemas[`L${i}`] = {
        type: 'object',
        properties: Object.fromEntries(
          Array.from({ length: 10 }, (_, k) => [
            `p${k}`,
            { $ref: `#/components/schemas/L${i - 1}` },
          ]),
        ),
      };
    }
    const resolve = createRefResolver(
      { components: { schemas } },
      { maxNodes: 100_000, maxDepth: 20 },
    );
    expect(() => resolve({ $ref: '#/components/schemas/L9' })).toThrow(
      /too large once its references are expanded/,
    );
  });

  it('refuses unsupported versions', () => {
    expect(() => parseOpenApi({ swagger: '1.2', info: {}, paths: {} }, {})).toThrow(
      /Swagger 2.0 and OpenAPI 3.0 and 3.1/,
    );
  });
});

describe('detecting the format', () => {
  it('detects OpenAPI, Swagger and Postman', async () => {
    expect(detectImportFormat(await parseDefinitionText(fixture('petstore-v2.json')))).toBe(
      'openapi',
    );
    expect(detectImportFormat(await parseDefinitionText(fixture('petstore-v3.yaml')))).toBe(
      'openapi',
    );
    expect(detectImportFormat(await parseDefinitionText(fixture('collection-v21.json')))).toBe(
      'postman',
    );
    expect(detectImportFormat({ hello: 'world' })).toBeUndefined();
    expect(detectImportFormat(['a'])).toBeUndefined();
  });

  it('yaml bomb is 422', async () => {
    const bomb = [
      'a: &a ["x","x","x","x","x","x","x","x","x"]',
      'b: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a]',
      'c: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b]',
      'd: &d [*c,*c,*c,*c,*c,*c,*c,*c,*c]',
      'e: &e [*d,*d,*d,*d,*d,*d,*d,*d,*d]',
      'f: &f [*e,*e,*e,*e,*e,*e,*e,*e,*e]',
      'g: &g [*f,*f,*f,*f,*f,*f,*f,*f,*f]',
      'h: &h [*g,*g,*g,*g,*g,*g,*g,*g,*g]',
      'i: &i [*h,*h,*h,*h,*h,*h,*h,*h,*h]',
      'openapi: 3.0.0',
    ].join('\n');
    await expect(parseDefinitionText(bomb)).rejects.toThrow(
      expect.objectContaining({ status: 422, message: expect.stringMatching(/too many aliases/) }),
    );
  });

  it('refuses text that is neither JSON nor YAML', async () => {
    await expect(parseDefinitionText('{ "unterminated": ')).rejects.toThrow(
      expect.objectContaining({ status: 422 }),
    );
    await expect(parseDefinitionText('just words')).rejects.toThrow(
      /isn't an OpenAPI or Postman definition/,
    );
  });
});
