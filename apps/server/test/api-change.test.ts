import type { ApiChangeDetail, ApiParameter } from '@runvey/contracts';
import { describe, expect, it } from 'vitest';
import {
  type DiffableDef,
  diffEndpoint,
  flattenSchema,
  MAX_ENDPOINTS,
  summarizeChanges,
} from '../src/services/api-change.ts';

type Over = Partial<DiffableDef>;
const base = (over: Over = {}): DiffableDef => ({
  method: 'POST',
  path: '/items',
  operationId: 'op',
  tag: 't',
  summary: 's',
  description: 'd',
  parameters: [],
  requestBody: null,
  responses: [
    {
      status: '200',
      description: null,
      contentType: 'application/json',
      example: null,
      schema: { type: 'object', properties: { id: { type: 'integer' } } },
    },
  ],
  specFingerprint: 'op',
  ...over,
});
const body = (schema: unknown, required = false, contentType = 'application/json') => ({
  required,
  contentType,
  schema,
  example: null,
});
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const resp = (schema: unknown, status = '200') => ({
  status,
  description: null,
  contentType: 'application/json',
  schema,
  example: null,
});
const q = (
  name: string,
  required: boolean,
  schema: unknown = { type: 'string' },
  loc: ApiParameter['in'] = 'query',
): ApiParameter => ({
  name,
  in: loc,
  required,
  schema,
  description: null,
  example: null,
});
const d = (o: Over, n: Over) => diffEndpoint(base(o), base(n));
const has = (ds: ApiChangeDetail[], level: string, code: string, msg?: RegExp) =>
  ds.some((x) => x.level === level && x.code === code && (!msg || msg.test(x.message)));

describe('diffEndpoint', () => {
  it('finds nothing in identical endpoints', () => {
    expect(d({}, {})).toEqual([]);
  });

  it('a required parameter added is breaking', () => {
    expect(
      has(d({}, { parameters: [q('limit', true)] }), 'breaking', 'request-param-required-added'),
    ).toBe(true);
    expect(
      has(
        d({ parameters: [q('limit', false)] }, { parameters: [q('limit', true)] }),
        'breaking',
        'request-param-required',
        /^Query parameter "limit" is now required$/,
      ),
    ).toBe(true);
  });

  it('flags breaking request changes', () => {
    expect(
      has(
        d(
          { parameters: [q('n', false, { type: 'integer' })] },
          { parameters: [q('n', false, { type: 'string' })] },
        ),
        'breaking',
        'request-param-type-changed',
      ),
    ).toBe(true);
    expect(
      has(
        d(
          { parameters: [q('id', true, undefined, 'query')] },
          { parameters: [q('id', true, undefined, 'header')] },
        ),
        'breaking',
        'request-param-location-changed',
      ),
    ).toBe(true);
    expect(
      has(
        d({}, { requestBody: body({ type: 'object' }, true) }),
        'breaking',
        'request-body-required-added',
      ),
    ).toBe(true);
    expect(
      has(
        d(
          {
            requestBody: body(
              obj({ items: { type: 'array', items: obj({ qty: { type: 'integer' } }) } }),
            ),
          },
          {
            requestBody: body(
              obj({ items: { type: 'array', items: obj({ qty: { type: 'string' } }) } }),
            ),
          },
        ),
        'breaking',
        'request-property-type-changed',
        /^Request body property "items\[\]\.qty" changed type from integer to string$/,
      ),
    ).toBe(true);
    expect(
      has(
        d(
          { requestBody: body(obj({ k: { type: 'string', enum: ['a', 'b'] } })) },
          { requestBody: body(obj({ k: { type: 'string', enum: ['a'] } })) },
        ),
        'breaking',
        'request-enum-value-removed',
      ),
    ).toBe(true);
    expect(has(d({}, { path: '/things' }), 'breaking', 'endpoint-path-changed')).toBe(true);
  });

  it('flags breaking response changes', () => {
    expect(has(d({}, { responses: [] }), 'breaking', 'response-success-removed')).toBe(true);
    expect(
      has(
        d(
          { responses: [resp(obj({ user: obj({ email: { type: 'string' } }) }))] },
          { responses: [resp(obj({ user: obj({}) }))] },
        ),
        'breaking',
        'response-property-removed',
        /^Response 200: property "user\.email" was removed$/,
      ),
    ).toBe(true);
  });

  it('an optional field added is non-breaking', () => {
    expect(has(d({}, { parameters: [q('p', false)] }), 'non-breaking', 'request-param-added')).toBe(
      true,
    );
    expect(
      has(
        d(
          { requestBody: body(obj({ a: { type: 'string' } })) },
          { requestBody: body(obj({ a: { type: 'string' }, b: { type: 'string' } })) },
        ),
        'non-breaking',
        'request-property-added',
      ),
    ).toBe(true);
    expect(
      has(
        d({}, { responses: [resp(obj({ id: { type: 'integer' }, extra: { type: 'string' } }))] }),
        'non-breaking',
        'response-property-added',
      ),
    ).toBe(true);
    expect(
      has(
        d({}, { responses: [...base().responses, resp({ type: 'object' }, '404')] }),
        'non-breaking',
        'response-status-added',
      ),
    ).toBe(true);
  });

  it('reports text changes and removed parameters as info', () => {
    const txt = d({}, { summary: 'new', description: 'new d', tag: 'u' });
    expect(txt).toHaveLength(3);
    expect(txt.every((x) => x.level === 'info')).toBe(true);
    expect(has(d({ parameters: [q('p', false)] }, {}), 'info', 'request-param-removed')).toBe(true);
    const enumAdd = d(
      { responses: [resp(obj({ s: { type: 'string', enum: ['a'] } }))] },
      { responses: [resp(obj({ s: { type: 'string', enum: ['a', 'b'] } }))] },
    );
    expect(has(enumAdd, 'info', 'response-enum-value-added', /strict enum handling/)).toBe(true);
  });

  it('walks cyclic, deep and allOf schemas safely', () => {
    const cyc: { type: string; properties: Record<string, unknown> } = {
      type: 'object',
      properties: { a: { type: 'string' } },
    };
    cyc.properties.self = cyc;
    expect(flattenSchema(cyc).has('a')).toBe(true);
    let deep: unknown = { type: 'string' };
    for (let i = 0; i < 40; i++) deep = { type: 'object', properties: { n: deep } };
    expect(flattenSchema(deep).size).toBeLessThanOrEqual(22);
    expect(
      flattenSchema({
        allOf: [obj({ a: { type: 'string' } }, ['a']), obj({ b: { type: 'integer' } })],
      }).get('a')?.required,
    ).toBe(true);
  });
});

describe('summarizeChanges', () => {
  const stored = (id: string, over: Over = {}) => ({ ...base(over), id, edited: false });

  it('an added and a removed endpoint', () => {
    const s = summarizeChanges(
      [
        stored('1', { operationId: 'keep', specFingerprint: 'keep' }),
        stored('2', { operationId: 'gone', specFingerprint: 'gone', path: '/gone' }),
      ],
      [
        base({ operationId: 'keep', specFingerprint: 'keep' }),
        base({ operationId: 'fresh', specFingerprint: 'fresh', path: '/fresh' }),
      ],
    );
    expect(s.added).toEqual([expect.objectContaining({ path: '/fresh', operationId: 'fresh' })]);
    expect(s.removed).toEqual([
      expect.objectContaining({ path: '/gone', apiId: '2', usage: { tests: [] } }),
    ]);
    expect(s.counts).toMatchObject({ added: 1, removed: 1, changed: 0, breaking: 1 });
    expect(s.unchanged).toBe(false);
  });

  it('reports edited endpoints apart, comparing the Runvey version with the definition', () => {
    const s = summarizeChanges([{ ...stored('1', { path: '/mine' }), edited: true }], [base()]);
    expect(s.changed).toEqual([]);
    expect(s.edited).toEqual([
      expect.objectContaining({
        apiId: '1',
        inSpec: true,
        details: [expect.objectContaining({ message: 'Path changed from /mine to /items' })],
      }),
    ]);
  });

  it('pairs repeated fingerprints in order instead of collapsing them', () => {
    const s = summarizeChanges([stored('1'), stored('2')], [base(), base(), base()]);
    expect(s.counts).toMatchObject({ added: 1, removed: 0, changed: 0 });
  });

  it('caps long lists but keeps full counts', () => {
    const many = Array.from({ length: MAX_ENDPOINTS + 5 }, (_, i) =>
      base({ specFingerprint: `op${i}`, path: `/p${i}` }),
    );
    const s = summarizeChanges([], many);
    expect(s.added).toHaveLength(MAX_ENDPOINTS);
    expect(s.counts.added).toBe(MAX_ENDPOINTS + 5);
    expect(s.truncated).toBe(true);
  });
});
