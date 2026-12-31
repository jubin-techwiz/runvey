import { describe, expect, it } from 'vitest';
import { requestBodyText, sampleFromSchema } from './request-body-sample.ts';

const json = (schema: unknown, example: unknown = null) => ({
  required: true,
  contentType: 'application/json',
  schema,
  example,
});

describe('sampleFromSchema', () => {
  it('fills an object with a placeholder per property type', () => {
    expect(
      sampleFromSchema({
        type: 'object',
        properties: {
          name: { type: 'string' },
          age: { type: 'integer' },
          price: { type: 'number' },
          active: { type: 'boolean' },
          tags: { type: 'array', items: { type: 'string' } },
          owner: { type: 'object', properties: { email: { type: 'string', format: 'email' } } },
        },
      }),
    ).toEqual({
      name: 'string',
      age: 0,
      price: 0,
      active: true,
      tags: ['string'],
      owner: { email: 'user@example.com' },
    });
  });

  it("prefers a schema's own example, default, const or first enum value", () => {
    expect(
      sampleFromSchema({
        type: 'object',
        properties: {
          a: { type: 'string', example: 'doggie' },
          b: { type: 'integer', default: 10 },
          c: { const: 'fixed' },
          status: { type: 'string', enum: ['available', 'sold'] },
        },
      }),
    ).toEqual({ a: 'doggie', b: 10, c: 'fixed', status: 'available' });
  });

  it('leaves out read-only properties, which a server sets itself', () => {
    expect(
      sampleFromSchema({
        type: 'object',
        properties: { id: { type: 'integer', readOnly: true }, name: { type: 'string' } },
      }),
    ).toEqual({ name: 'string' });
  });

  it('takes the first choice of oneOf/anyOf, merges allOf and skips null in a type list', () => {
    expect(sampleFromSchema({ oneOf: [{ type: 'string' }, { type: 'integer' }] })).toBe('string');
    expect(sampleFromSchema({ anyOf: [{ type: 'integer' }] })).toBe(0);
    expect(
      sampleFromSchema({
        allOf: [
          { type: 'object', properties: { a: { type: 'string' } } },
          { type: 'object', properties: { b: { type: 'boolean' } } },
        ],
      }),
    ).toEqual({ a: 'string', b: true });
    expect(sampleFromSchema({ type: ['null', 'integer'] })).toBe(0);
  });

  it('gives common string formats a value of the right shape', () => {
    expect(sampleFromSchema({ type: 'string', format: 'date-time' })).toBe('2026-01-01T00:00:00Z');
    expect(sampleFromSchema({ type: 'string', format: 'date' })).toBe('2026-01-01');
    expect(sampleFromSchema({ type: 'string', format: 'uuid' })).toBe(
      '00000000-0000-0000-0000-000000000000',
    );
    expect(sampleFromSchema({ type: 'string', format: 'uri' })).toBe('https://example.com');
  });

  // A cycle the importer couldn't expand stays as {"$ref": …}; it must not loop or appear.
  it('stops at an unexpanded $ref and at deep nesting', () => {
    expect(
      sampleFromSchema({
        type: 'object',
        properties: { name: { type: 'string' }, parent: { $ref: '#/components/schemas/Node' } },
      }),
    ).toEqual({ name: 'string' });
    let deep: Record<string, unknown> = { type: 'string' };
    for (let i = 0; i < 40; i++) deep = { type: 'object', properties: { next: deep } };
    expect(JSON.stringify(sampleFromSchema(deep)).length).toBeLessThan(200);
  });
});

describe('requestBodyText', () => {
  it("uses the spec's example when there is one", () => {
    expect(requestBodyText(json({ type: 'object' }, { name: 'Rex' }))).toBe(
      '{\n  "name": "Rex"\n}',
    );
    expect(requestBodyText(json(null, '<pet/>'))).toBe('<pet/>');
  });

  it('builds a sample from the schema when there is no example', () => {
    expect(
      requestBodyText(json({ type: 'object', properties: { name: { type: 'string' } } })),
    ).toBe('{\n  "name": "string"\n}');
    expect(
      requestBodyText({
        ...json({ type: 'object', properties: { a: { type: 'integer' } } }),
        contentType: 'application/merge-patch+json',
      }),
    ).toBe('{\n  "a": 0\n}');
  });

  it('gives nothing for no body, no schema, or a body that is not JSON', () => {
    expect(requestBodyText(null)).toBeUndefined();
    expect(requestBodyText(json(null))).toBeUndefined();
    expect(
      requestBodyText({
        ...json({ type: 'object', properties: { a: { type: 'string' } } }),
        contentType: 'application/x-www-form-urlencoded',
      }),
    ).toBeUndefined();
  });
});
