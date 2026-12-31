import { describe, expect, it } from 'vitest';
import { chainOf, placeAfter } from './canvas-order.ts';

const ids = ['a', 'b', 'c', 'd'];

describe('canvas order', () => {
  it('a line forward moves its target to just after its source', () => {
    expect(placeAfter(ids, { source: 'a', target: 'c' })).toEqual(['a', 'c', 'b', 'd']);
  });

  // Lines drawn backwards: b→a once gave c,d,a,b and d→a did nothing.
  it('a line backwards moves its target to just after its source', () => {
    expect(placeAfter(ids, { source: 'b', target: 'a' })).toEqual(['b', 'a', 'c', 'd']);
    expect(placeAfter(ids, { source: 'd', target: 'a' })).toEqual(['b', 'c', 'd', 'a']);
    expect(placeAfter(ids, { source: 'c', target: 'b' })).toEqual(['a', 'c', 'b', 'd']);
  });

  it('a line that matches the order, to itself or to an unknown box changes nothing', () => {
    expect(placeAfter(ids, { source: 'a', target: 'b' })).toEqual(ids);
    expect(placeAfter(ids, { source: 'a', target: 'a' })).toEqual(ids);
    expect(placeAfter(ids, { source: 'x', target: 'a' })).toEqual(ids);
  });

  it('the lines join steps in their order', () => {
    expect(chainOf(['a', 'b', 'c'])).toEqual([
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
    ]);
  });
});
