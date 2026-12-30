import type { BrowserAction, BrowserPacing } from '@runvey/contracts';
import type { Page } from 'playwright-core';
import { settle } from './settle.ts';

// What happens before each interactive action (click, fill, type, select, check, uncheck):
// - smart: settle. A full settle when the action before it could have started work on the page
//   (click, select, navigate, waitForNavigation, waitForSelector), a light one otherwise.
// - natural: the same, after the pause recorded before the action (400 ms when none was).
// - instant: only wait for requests already in flight.
// The first action never waits; waits and passive actions have their own.

export const INTERACTIVE: ReadonlySet<BrowserAction['type']> = new Set([
  'click',
  'fill',
  'type',
  'select',
  'check',
  'uncheck',
]);
const STARTS_WORK: ReadonlySet<BrowserAction['type']> = new Set([
  'click',
  'select',
  'navigate',
  'waitForNavigation',
  'waitForSelector',
]);
export const NATURAL_PAUSE_FLOOR_MS = 400;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function beforeAction(
  actions: readonly BrowserAction[],
  index: number,
  pacing: BrowserPacing,
  page: Page,
): Promise<void> {
  const action = actions[index];
  if (!action || index === 0 || !INTERACTIVE.has(action.type)) return;
  if (pacing === 'instant') return settle(page, 'instant');
  if (pacing === 'natural') {
    const pause = 'pauseBeforeMs' in action ? action.pauseBeforeMs : undefined;
    await sleep(pause ?? NATURAL_PAUSE_FLOOR_MS);
  }
  const previous = actions[index - 1]?.type;
  await settle(page, previous && !STARTS_WORK.has(previous) ? 'light' : 'full');
}
