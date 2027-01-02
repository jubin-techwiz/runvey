import {
  ExplainProposal,
  FixSelectorProposal,
  GenerateTestsProposal,
  ImproveRecordingProposal,
  providerJsonSchema,
  ReviewProposal,
  SuggestAssertionsProposal,
} from '@runvey/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseAnswer } from '../../src/ai/json-output.ts';
import { fromStrictAnswer, strictJsonSchema } from '../../src/ai/structured-output.ts';

type Node = Record<string, unknown>;
const PROPOSALS = {
  ExplainProposal,
  FixSelectorProposal,
  GenerateTestsProposal,
  ImproveRecordingProposal,
  ReviewProposal,
  SuggestAssertionsProposal,
};
// Keywords neither Claude's nor OpenAI's strict structured outputs accept.
const UNSUPPORTED = [
  'oneOf',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'maxItems',
  'pattern',
  'default',
  'propertyNames',
  '$schema',
];

// Every schema node: $defs entries, properties, items and union branches.
function nodes(n: unknown, out: Node[] = []): Node[] {
  if (!n || typeof n !== 'object' || Array.isArray(n)) return out;
  const o = n as Node;
  out.push(o);
  for (const d of Object.values((o.$defs ?? {}) as Node)) nodes(d, out);
  for (const p of Object.values((o.properties ?? {}) as Node)) nodes(p, out);
  if (o.items) nodes(o.items, out);
  if (o.additionalProperties && typeof o.additionalProperties === 'object')
    nodes(o.additionalProperties, out);
  for (const b of (o.anyOf ?? o.oneOf ?? o.allOf ?? []) as unknown[]) nodes(b, out);
  return out;
}

describe('strict structured-output schema', () => {
  for (const [name, proposal] of Object.entries(PROPOSALS)) {
    it(`${name} fits Claude's and OpenAI's strict mode`, () => {
      const strict = strictJsonSchema(providerJsonSchema(proposal));
      for (const n of nodes(strict)) {
        for (const k of UNSUPPORTED) expect(n, `${name}: ${k}`).not.toHaveProperty(k);
        if (n.minItems !== undefined) expect([0, 1]).toContain(n.minItems);
        expect(
          n.type !== undefined ||
            n.anyOf !== undefined ||
            n.allOf !== undefined ||
            n.$ref !== undefined ||
            n.const !== undefined ||
            n.enum !== undefined,
          `${name}: a node without a type`,
        ).toBe(true);
        const types = Array.isArray(n.type) ? n.type : [n.type];
        if (types.includes('object')) {
          expect(n.additionalProperties, `${name}: an open object`).toBe(false);
          const props = Object.keys((n.properties ?? {}) as Node);
          expect([...((n.required ?? []) as string[])].sort()).toEqual([...props].sort());
        }
      }
    });
  }

  it('keeps what was dropped as a hint in the description', () => {
    const strict = strictJsonSchema(
      providerJsonSchema(z.object({ name: z.string().min(1).max(40) }).strict()),
    ) as { properties: { name: Node } };
    expect(strict.properties.name.description).toMatch(/maxLength: 40/);
  });

  it('turns an optional property into a required nullable one', () => {
    const strict = strictJsonSchema(
      providerJsonSchema(z.object({ a: z.string(), b: z.number().optional() }).strict()),
    ) as { required: string[]; properties: { b: Node } };
    expect(strict.required).toEqual(['a', 'b']);
    expect(strict.properties.b.anyOf).toEqual([{ type: 'number' }, { type: 'null' }]);
  });

  it('sends a map as a list of name and value pairs', () => {
    const strict = strictJsonSchema(
      providerJsonSchema(z.object({ m: z.record(z.string(), z.string()) }).strict()),
    ) as { properties: { m: Node } };
    expect(strict.properties.m).toMatchObject({
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, value: { type: 'string' } },
        required: ['name', 'value'],
        additionalProperties: false,
      },
    });
  });
});

describe('reading a strict answer back', () => {
  const Shape = z
    .object({
      a: z.string(),
      b: z.string().optional(),
      m: z.record(z.string(), z.string()).default({}),
      pick: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('one'), headers: z.record(z.string(), z.string()) }).strict(),
        z.object({ kind: z.literal('two'), n: z.number().optional() }).strict(),
      ]),
    })
    .strict();
  const json = providerJsonSchema(Shape);

  it('drops nulls for optional properties and rebuilds maps, inside unions too', () => {
    const answer = {
      a: 'x',
      b: null,
      m: [{ name: 'k', value: 'v' }],
      pick: { kind: 'one', headers: [{ name: 'accept', value: 'application/json' }] },
    };
    expect(Shape.parse(fromStrictAnswer(json, answer))).toEqual({
      a: 'x',
      m: { k: 'v' },
      pick: { kind: 'one', headers: { accept: 'application/json' } },
    });
    expect(
      Shape.parse(
        fromStrictAnswer(json, { a: 'x', b: null, m: null, pick: { kind: 'two', n: null } }),
      ),
    ).toEqual({ a: 'x', m: {}, pick: { kind: 'two' } });
  });

  it('leaves an answer already in the plain shape alone', () => {
    const plain = { a: 'x', m: { k: 'v' }, pick: { kind: 'one', headers: { h: '1' } } };
    expect(fromStrictAnswer(json, plain)).toEqual(plain);
  });

  it('parseAnswer reads a strict answer when given the schema JSON', () => {
    const text = JSON.stringify({ a: 'x', b: null, m: [], pick: { kind: 'two', n: 3 } });
    expect(parseAnswer(text, Shape, json)).toEqual({
      ok: true,
      value: { a: 'x', m: {}, pick: { kind: 'two', n: 3 } },
    });
  });

  it('reads a strict GenerateTests answer with headers and query', () => {
    const answer = {
      drafts: [
        {
          name: 'Lists pets',
          request: {
            method: 'GET',
            url: '/pets',
            pathParams: [],
            query: [{ name: 'limit', value: '10' }],
            headers: [{ name: 'accept', value: 'application/json' }],
            body: null,
            form: null,
          },
          assertions: [],
        },
      ],
    };
    const out = GenerateTestsProposal.parse(
      fromStrictAnswer(providerJsonSchema(GenerateTestsProposal), answer),
    );
    expect(out.drafts[0]?.request).toEqual({
      method: 'GET',
      url: '/pets',
      pathParams: {},
      query: { limit: '10' },
      headers: { accept: 'application/json' },
    });
  });
});
