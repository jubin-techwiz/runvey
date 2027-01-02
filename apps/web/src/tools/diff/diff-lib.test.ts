import { describe, expect, it } from 'vitest';
import { display, normaliseJson, parseJson, structuralDiff } from './diff-lib.ts';

const parsed = (text: string) => {
  const r = parseJson(text);
  if (!r.ok) throw new Error(r.message);
  return r.value;
};

describe('normaliseJson', () => {
  it('key order ignored when sorting', () => {
    const a = normaliseJson('{"b":1,"a":{"d":2,"c":3}}', { sortKeys: true });
    const b = normaliseJson('{"a":{"c":3,"d":2},"b":1}', { sortKeys: true });
    expect(a).toEqual(b);
    expect(a).toEqual({
      ok: true,
      text: '{\n  "a": {\n    "c": 3,\n    "d": 2\n  },\n  "b": 1\n}',
    });
    expect(normaliseJson('{"b":1,"a":2}', { sortKeys: false })).toEqual({
      ok: true,
      text: '{\n  "b": 1,\n  "a": 2\n}',
    });
  });

  it('names the line and column of a problem', () => {
    expect(normaliseJson('{\n  "a": 1,\n}', { sortKeys: false })).toEqual({
      ok: false,
      message: 'Line 3, column 1: expected a key in double quotes.',
    });
    expect(normaliseJson('', { sortKeys: false })).toEqual({
      ok: false,
      message: 'Line 1, column 1: expected a value.',
    });
  });

  it('large numbers keep their digits', () => {
    const r = normaliseJson('{"id":12345678901234567890,"price":19.00,"tiny":1e-400}', {
      sortKeys: false,
    });
    expect(r).toEqual({
      ok: true,
      text: '{\n  "id": 12345678901234567890,\n  "price": 19.00,\n  "tiny": 1e-400\n}',
    });
  });

  it('keeps empty containers and escapes', () => {
    expect(normaliseJson('{"a":[],"b":{},"c":"x\\"y\\u00e9"}', { sortKeys: false })).toEqual({
      ok: true,
      text: '{\n  "a": [],\n  "b": {},\n  "c": "x\\"yé"\n}',
    });
  });
});

describe('structuralDiff', () => {
  it('structural paths for added, removed and changed', () => {
    const a = parsed(
      '{"cartId":"c1","items":[{"sku":"TEE","price":19.00}],"total":19.00,"note":"x"}',
    );
    const b = parsed(
      '{"cartId":"c1","items":[{"sku":"TEE","price":17.10}],"total":17.10,"discount":"SPRING10"}',
    );
    expect(
      structuralDiff(a, b).map((d) => [d.path, d.kind, display(d.before), display(d.after)]),
    ).toEqual([
      ['$.items[0].price', 'changed', '19.00', '17.10'],
      ['$.total', 'changed', '19.00', '17.10'],
      ['$.note', 'removed', '"x"', ''],
      ['$.discount', 'added', '', '"SPRING10"'],
    ]);
  });

  it('arrays compared by index', () => {
    const d = structuralDiff(parsed('[1,2,3]'), parsed('[1,3]'));
    expect(d.map((x) => [x.path, x.kind])).toEqual([
      ['$[1]', 'changed'],
      ['$[2]', 'removed'],
    ]);
  });

  it('large numbers keep their digits', () => {
    const d = structuralDiff(
      parsed('{"n":12345678901234567890}'),
      parsed('{"n":12345678901234567891}'),
    );
    expect(d).toHaveLength(1);
    expect(display(d[0]?.before)).toBe('12345678901234567890');
    expect(display(d[0]?.after)).toBe('12345678901234567891');
  });

  it('the same number written differently is not a change', () => {
    expect(structuralDiff(parsed('{"p":19.0,"q":1e2}'), parsed('{"p":19.00,"q":100}'))).toEqual([]);
  });

  it('odd keys are bracketed, and a type change is a change', () => {
    const d = structuralDiff(parsed('{"a b":1,"c":{"x":1}}'), parsed('{"a b":2,"c":[1]}'));
    expect(d.map((x) => [x.path, x.kind])).toEqual([
      ['$["a b"]', 'changed'],
      ['$.c', 'changed'],
    ]);
  });
});
