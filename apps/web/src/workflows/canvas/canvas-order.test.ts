import { describe, expect, it } from 'vitest';
import { connect, orderFromEdges } from './canvas-order.ts';

const e = (source: string, target: string) => ({ source, target });

describe('canvas order', () => {
  it('a chain gives its order', () => {
    expect(orderFromEdges(['a', 'b', 'c'], [e('c', 'a'), e('b', 'c')])).toEqual(['b', 'c', 'a']);
  });

  it('unconnected boxes go last in their current order', () => {
    expect(orderFromEdges(['a', 'b', 'c'], [e('b', 'a')])).toEqual(['b', 'a', 'c']);
    expect(orderFromEdges(['a', 'b', 'c'], [])).toEqual(['a', 'b', 'c']);
  });

  it('connecting replaces the old line', () => {
    const chain = [e('a', 'b'), e('b', 'c'), e('c', 'd')];
    const next = connect(chain, { source: 'a', target: 'c' });
    expect(next).toEqual([e('c', 'd'), e('a', 'c')]);
    expect(orderFromEdges(['a', 'b', 'c', 'd'], next)).toEqual(['a', 'c', 'd', 'b']);
  });

  it('a cycle does not loop', () => {
    expect(orderFromEdges(['a', 'b', 'c'], [e('a', 'b'), e('b', 'c'), e('c', 'a')])).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(orderFromEdges(['a', 'b'], [e('a', 'a')])).toEqual(['a', 'b']);
  });
});
