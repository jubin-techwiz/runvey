import type { BrowserActionTarget } from '@runvey/contracts';
import type { Frame, Locator, Page } from 'playwright-core';
import type { RunBrowser } from './run-sessions.ts';

// Which page, and which frame in it, an action acts on.
// page: 'main' (or unset) is the active page; 'last-popup' is the page opened last; anything else
// is part of an open page's URL (the newest match wins; the active page when none matches).
// frame: a CSS selector for an iframe on that page.

export type ResolvedTarget = {
  page: Page;
  locator(selector: string): Locator;
  // The frame itself, for evaluate.
  frame(): Promise<Frame>;
};

export function resolvePage(run: { browser: RunBrowser }, ref?: string): Page {
  const { activePage, pages } = run.browser;
  if (!ref || ref === 'main') return activePage;
  if (ref === 'last-popup') return pages[pages.length - 1] ?? activePage;
  const needle = ref.toLowerCase();
  return [...pages].reverse().find((p) => p.url().toLowerCase().includes(needle)) ?? activePage;
}

export function resolveTarget(
  run: { browser: RunBrowser },
  target?: BrowserActionTarget,
): ResolvedTarget {
  const page = resolvePage(run, target?.page);
  const frameSelector = target?.frame;
  if (!frameSelector) {
    return { page, locator: (s) => page.locator(s), frame: async () => page.mainFrame() };
  }
  const inFrame = page.frameLocator(frameSelector);
  return {
    page,
    locator: (s) => inFrame.locator(s),
    frame: async () => {
      const handle = await page.locator(frameSelector).first().elementHandle({ timeout: 5000 });
      const frame = await handle?.contentFrame();
      if (!frame) throw new Error(`"${frameSelector}" isn't an iframe on this page.`);
      return frame;
    },
  };
}
