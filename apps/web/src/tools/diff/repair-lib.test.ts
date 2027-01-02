import { describe, expect, it } from 'vitest';
import { repair } from './repair-lib.ts';

describe('repair', () => {
  it('trailing commas, single quotes, comments and unquoted keys are fixed and listed', () => {
    const before = [
      '{',
      "  'cartId': 'c_81f2',",
      '  items: [',
      '    { "sku": "TEE-M", "qty": 1 },',
      '  ],',
      '  // total is optional',
      '}',
    ].join('\n');
    const r = repair(before);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(JSON.parse(r.text)).toEqual({ cartId: 'c_81f2', items: [{ sku: 'TEE-M', qty: 1 }] });
    expect(r.changes).toEqual([
      'Line 2: single quotes changed to double quotes',
      'Line 3: key items quoted',
      'Line 4: trailing comma removed',
      'Line 5: trailing comma removed',
      'Line 6: comment removed',
    ]);
  });

  it('Python-style values are listed', () => {
    const r = repair('{"a": True, "b": None}');
    expect(r.ok && JSON.parse(r.text)).toEqual({ a: true, b: null });
    expect(r.ok && r.changes).toEqual([
      'Line 1: True changed to true',
      'Line 1: None changed to null',
    ]);
  });

  it.each(['The cart total is wrong', 'hello', '', '   ', 'Error 500: upstream'])(
    'plain text is refused with the exact message: %j',
    (text) => {
      expect(repair(text)).toEqual({ ok: false, message: "This doesn't look like JSON." });
    },
  );

  it('several values are wrapped in an array', () => {
    const r = repair('{"a":1}\n{"b":2}');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(JSON.parse(r.text)).toEqual([{ a: 1 }, { b: 2 }]);
    expect(r.changes).toEqual(['2 values wrapped in an array']);
  });

  it('valid JSON needs nothing', () => {
    expect(repair('{"a":1}')).toEqual({ ok: true, text: '{"a":1}', changes: [] });
  });

  it('keeps large numbers as written', () => {
    const r = repair("{'n': 12345678901234567890}");
    expect(r.ok && r.text).toContain('12345678901234567890');
  });
});
