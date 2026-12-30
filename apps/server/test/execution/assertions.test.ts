import type { Assertion } from '@runvey/contracts';
import { describe, expect, it } from 'vitest';
import { evaluateAssertions } from '../../src/execution/assertions.ts';
import { runExtracts } from '../../src/execution/extracts.ts';
import { jsonFirst, jsonQuery, parseJsonBody } from '../../src/execution/jsonpath.ts';

const res = (status: number, body: unknown) => ({
  status,
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const one = (r: Parameters<typeof evaluateAssertions>[0], a: Assertion) => {
  const [result] = evaluateAssertions(r, [a]);
  if (!result) throw new Error('no result');
  return result;
};

describe('assertions', () => {
  it('status equals and notEquals', () => {
    expect(one(res(200, ''), { type: 'status', op: 'equals', expected: 200 })).toEqual({
      name: 'status equals 200',
      passed: true,
      expected: '200',
      actual: '200',
    });
    expect(one(res(404, ''), { type: 'status', op: 'equals', expected: 200 })).toMatchObject({
      passed: false,
      detail: 'expected 200, got 404',
      actual: '404',
    });
    expect(one(res(404, ''), { type: 'status', op: 'notEquals', expected: 200 }).passed).toBe(true);
    expect(one(res(200, ''), { type: 'status', op: 'notEquals', expected: 200 })).toMatchObject({
      name: 'status notEquals 200',
      passed: false,
    });
  });

  it('unknown op on status means equals', () => {
    const a = { type: 'status', op: 'bogus', expected: 201 } as unknown as Assertion;
    expect(one(res(201, ''), a).passed).toBe(true);
    expect(one(res(200, ''), a).passed).toBe(false);
  });

  it('contains searches the raw body', () => {
    const r = res(200, { a: 'x y' });
    expect(one(r, { type: 'contains', expected: '"a":"x y"' })).toMatchObject({
      name: 'body contains ""a":"x y""',
      passed: true,
    });
    expect(one(r, { type: 'contains', expected: 'zzz' })).toMatchObject({
      passed: false,
      detail: 'did not contain "zzz"',
    });
  });

  it('jsonpath exists, equals (loose: 200 equals "200"), notEquals, matches', () => {
    const r = res(200, { a: 1, code: 200, name: 'alpha', nested: { k: [1, 2] } });
    expect(one(r, { type: 'jsonpath', jsonPath: '$.a', op: 'exists' })).toMatchObject({
      name: '$.a exists',
      passed: true,
    });
    expect(one(r, { type: 'jsonpath', jsonPath: '$.x', op: 'exists' })).toMatchObject({
      passed: false,
      detail: 'no match at $.x',
    });
    expect(
      one(r, { type: 'jsonpath', jsonPath: '$.a', op: 'equals', expected: '1' }),
    ).toMatchObject({ name: '$.a equals 1', passed: true, expected: '1', actual: '1' });
    expect(
      one(r, { type: 'jsonpath', jsonPath: '$.code', op: 'equals', expected: '200' }).passed,
    ).toBe(true);
    expect(
      one(r, { type: 'jsonpath', jsonPath: '$.a', op: 'equals', expected: '2' }),
    ).toMatchObject({ passed: false, detail: 'expected 2, got 1' });
    expect(
      one(r, { type: 'jsonpath', jsonPath: '$.a', op: 'notEquals', expected: '2' }).passed,
    ).toBe(true);
    expect(
      one(r, { type: 'jsonpath', jsonPath: '$.a', op: 'notEquals', expected: '1' }),
    ).toMatchObject({ passed: false, detail: 'value 1 matched' });
    expect(
      one(r, { type: 'jsonpath', jsonPath: '$.name', op: 'matches', expected: '^al' }),
    ).toMatchObject({ name: '$.name matches /^al/', passed: true });
    expect(
      one(r, { type: 'jsonpath', jsonPath: '$.name', op: 'matches', expected: '^z' }),
    ).toMatchObject({ passed: false, detail: 'value "alpha" did not match /^z/' });
    expect(one(r, { type: 'jsonpath', jsonPath: '$.nested', op: 'exists' }).actual).toBe(
      '{"k":[1,2]}',
    );
  });

  it('long actual values are cut for display', () => {
    const r = res(200, { s: 'y'.repeat(800) });
    const actual = one(r, { type: 'jsonpath', jsonPath: '$.s', op: 'exists' }).actual ?? '';
    expect(actual).toHaveLength(501);
    expect(actual.endsWith('…')).toBe(true);
  });

  it('matches uses the safe regex engine', () => {
    const r = res(200, { s: `${'a'.repeat(40)}!` });
    const started = Date.now();
    const evil = one(r, { type: 'jsonpath', jsonPath: '$.s', op: 'matches', expected: '(a+)+$' });
    expect(evil.passed).toBe(false);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(
      one(r, { type: 'jsonpath', jsonPath: '$.s', op: 'matches', expected: 'a'.repeat(501) }),
    ).toMatchObject({
      passed: false,
      detail: 'assertion error: Regular expression is too long (500 characters maximum)',
    });
  });

  it('expected is compared literally ({{x}} is not filled)', () => {
    const r = res(200, { v: '{{x}}', w: 'filled' });
    expect(
      one(r, { type: 'jsonpath', jsonPath: '$.v', op: 'equals', expected: '{{x}}' }).passed,
    ).toBe(true);
    expect(
      one(r, { type: 'jsonpath', jsonPath: '$.w', op: 'equals', expected: '{{x}}' }).passed,
    ).toBe(false);
  });

  it('no response fails every assertion', () => {
    const results = evaluateAssertions(null, [
      { type: 'status', op: 'equals', expected: 200 },
      { type: 'contains', expected: 'x' },
    ]);
    expect(results).toHaveLength(2);
    for (const r of results) expect(r).toMatchObject({ passed: false, detail: 'no response' });
  });

  it('a custom name is kept', () => {
    expect(
      one(res(200, ''), { type: 'status', op: 'equals', expected: 200, name: 'is OK' }).name,
    ).toBe('is OK');
  });
});

describe('jsonpath', () => {
  it('returns [] for null data and bad paths, and parses bodies that are JSON', () => {
    expect(jsonQuery(null, '$.a')).toEqual([]);
    expect(jsonQuery({ a: 1 }, '$[?(@.a ==')).toEqual([]);
    expect(jsonFirst({ a: [5, 6] }, '$.a[*]')).toBe(5);
    expect(parseJsonBody('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonBody('plain text')).toBeUndefined();
  });
});

describe('extracts', () => {
  it('extracts take the first match and warn on none', () => {
    const body = { id: 7, items: [{ n: 'a' }, { n: 'b' }], obj: { k: true } };
    expect(
      runExtracts(body, [
        { variable: 'id', jsonPath: '$.id' },
        { variable: 'first', jsonPath: '$.items[*].n' },
        { variable: 'obj', jsonPath: '$.obj' },
        { variable: 'userId', jsonPath: '$.user.id' },
      ]),
    ).toEqual({
      values: { id: '7', first: 'a', obj: '{"k":true}' },
      warnings: ['Extract userId found nothing at $.user.id.'],
    });
  });

  it('a variable named __proto__ is kept as a plain value, not a prototype', () => {
    const { values } = runExtracts({ id: 7 }, [{ variable: '__proto__', jsonPath: '$.id' }]);
    expect(Object.getPrototypeOf(values)).toBe(Object.prototype);
    expect(Object.entries(values)).toEqual([['__proto__', '7']]);
  });
});
