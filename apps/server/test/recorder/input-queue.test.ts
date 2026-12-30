import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { InputQueue } from '../../src/recorder/input-queue.ts';
import { applyInput, type LiveInput } from '../../src/recorder/recording-live-view.ts';

// Chromium takes about a frame (~17 ms) per replayed event, while a person's mouse and trackpad
// send ~60 a second. Input waiting to be replayed is merged so a click never waits behind seconds
// of stale moves and scroll ticks.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const at = { x: 100, y: 200 };
const move = (x: number, y = 10): LiveInput => ({ type: 'mouse', action: 'move', x, y });
const wheel = (deltaY: number, point = at): LiveInput => ({
  type: 'mouse',
  action: 'wheel',
  ...point,
  deltaX: 0,
  deltaY,
});
const down: LiveInput = { type: 'mouse', action: 'down', button: 'left', ...at };
const up: LiveInput = { type: 'mouse', action: 'up', button: 'left', ...at };

function slowQueue(allowed = async () => true) {
  const applied: LiveInput[] = [];
  const inner = new InputQueue(async (input) => {
    applied.push(input);
    await sleep(20);
  });
  const queue = {
    push: (input: LiveInput) => inner.push(input, allowed),
    idle: () => inner.idle(),
  };
  return { queue, applied };
}

describe('live input queue', () => {
  it('a burst of moves and scroll ticks collapses, and the click after it is not kept waiting', async () => {
    const { queue, applied } = slowQueue();
    for (let i = 0; i < 30; i++) queue.push(move(10 + i));
    for (let i = 0; i < 30; i++) queue.push(wheel(10));
    queue.push(down);
    queue.push(up);
    const started = performance.now();
    await queue.idle();
    expect(performance.now() - started).toBeLessThan(300); // 62 events one by one: 1.2 s
    expect(applied).toEqual([move(10), wheel(300), down, up]);
  });

  it('keys and text keep their order and are never merged', async () => {
    const { queue, applied } = slowQueue();
    const keyDown: LiveInput = { type: 'key', action: 'down', key: 'a', code: 'KeyA' };
    const keyUp: LiveInput = { type: 'key', action: 'up', key: 'a', code: 'KeyA' };
    const text: LiveInput = { type: 'text', text: 'x' };
    for (const input of [move(1), keyDown, move(2), text, text, move(3), wheel(5), keyUp]) {
      queue.push(input);
    }
    await queue.idle();
    expect(applied).toEqual([move(1), keyDown, move(2), text, text, wheel(5), keyUp]);
  });

  it('scroll ticks at different points stay apart', async () => {
    const { queue, applied } = slowQueue();
    queue.push(move(0));
    queue.push(wheel(10));
    queue.push(wheel(10, { x: 300, y: 400 }));
    queue.push(wheel(10, { x: 300, y: 400 }));
    await queue.idle();
    expect(applied).toEqual([move(0), wheel(10), wheel(20, { x: 300, y: 400 })]);
  });

  it('input is dropped once the viewer may no longer drive the recording', async () => {
    const { queue, applied } = slowQueue(async () => false);
    queue.push(move(1));
    queue.push(down);
    await queue.idle();
    expect(applied).toEqual([]);
  });
});

describe('applying live input', () => {
  function fakePage() {
    const calls: string[] = [];
    const page = {
      mouse: {
        move: async (x: number, y: number) => void calls.push(`move ${x},${y}`),
        wheel: async (dx: number, dy: number) => void calls.push(`wheel ${dx},${dy}`),
        down: async () => void calls.push('down'),
        up: async () => void calls.push('up'),
      },
      keyboard: {},
    } as unknown as Page;
    return { page, calls };
  }

  it('a scroll tick where the pointer already is skips the extra move', async () => {
    const { page, calls } = fakePage();
    await applyInput(page, wheel(10), at);
    await applyInput(page, wheel(10, { x: 101, y: 200 }), at);
    await applyInput(page, wheel(10));
    expect(calls).toEqual([
      'wheel 0,10',
      'move 101,200',
      'wheel 0,10',
      'move 100,200',
      'wheel 0,10',
    ]);
  });
});
