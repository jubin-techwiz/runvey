import type { Browser, BrowserContext, Page } from 'playwright-core';
import type { BrowserPool } from './browser-pool.ts';
import { trackRequests } from './settle.ts';

// One browser context per run: created on the run's first browser step, shared by every browser
// step of the run (nested workflows too, so a sign-in carries over), and closed when the run
// ends however it ends. At most `max` contexts are open for runs (RUNVEY_MAX_BROWSER_SESSIONS); a
// run that needs one while all are taken waits its turn, and the wait counts against its time.

export const VIEWPORT = { width: 1280, height: 800 } as const;
export const CANCELLED = 'Cancelled.';

export type RunBrowser = {
  context: BrowserContext;
  // Open pages, in the order they opened; closed ones are removed.
  pages: Page[];
  // The page actions act on (popups can switch it).
  activePage: Page;
};

export type ContextOptions = {
  serviceWorkers?: 'allow' | 'block';
  // Off only for pages Runvey renders itself (the PDF tool), never for runs.
  javaScriptEnabled?: boolean;
  // For pages Runvey renders itself: the context's traffic goes to a proxy address nothing
  // listens on, so even loads Chromium makes outside request interception (prefetch, prerender)
  // reach nothing.
  noNetwork?: boolean;
};

const DEAD_PROXY = { server: 'http://127.0.0.1:9', bypass: '<-loopback>' };

const WEB = /^(https?|wss?|data|blob|about):/i;

// A fresh, isolated context with Runvey's browser rules: the fixed viewport, no downloads or bad
// certificates, service workers blocked unless allowed, no non-web schemes. Runs and recordings
// both start from one.
export async function newBrowserContext(
  browser: Browser,
  options: ContextOptions = {},
): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    serviceWorkers: options.serviceWorkers ?? 'block',
    javaScriptEnabled: options.javaScriptEnabled ?? true,
    ignoreHTTPSErrors: false,
    acceptDownloads: false,
    ...(options.noNetwork ? { proxy: DEAD_PROXY } : {}),
  });
  // No file:, chrome: or other non-web schemes, for navigations and sub-resources. Addresses are
  // the proxy's job.
  await context.route(
    (url) => !WEB.test(url.protocol),
    (route) => route.abort('blockedbyclient'),
  );
  // Settling before an action needs to know which requests are in flight.
  trackRequests(context);
  return context;
}

type Waiter = { resolve: () => void; reject: (err: Error) => void; signal: AbortSignal };

export class RunSessions {
  private readonly pool: BrowserPool;
  private readonly max: number;
  private readonly runs = new Map<string, Promise<RunBrowser>>();
  // Contexts being closed, so a second release waits for the first.
  private readonly closing = new Map<string, Promise<void>>();
  private readonly waiters: Waiter[] = [];
  private held = 0;

  constructor(pool: BrowserPool, opts: { max: number }) {
    this.pool = pool;
    this.max = opts.max;
  }

  // Contexts open (or opening) for runs.
  get active(): number {
    return this.held;
  }

  acquire(runId: string, signal: AbortSignal, options: ContextOptions = {}): Promise<RunBrowser> {
    const existing = this.runs.get(runId);
    if (existing) return existing;
    const created = this.open(signal, options);
    this.runs.set(runId, created);
    created.catch(() => {
      if (this.runs.get(runId) === created) this.runs.delete(runId);
    });
    return created;
  }

  // Closes the run's context and its pages, and resolves once it's closed (also for a second call
  // while the first is still closing). Safe to call for a run that never had one.
  release(runId: string): Promise<void> {
    const pending = this.closing.get(runId);
    if (pending) return pending;
    const entry = this.runs.get(runId);
    if (!entry) return Promise.resolve();
    this.runs.delete(runId);
    const closed = this.close(entry).finally(() => this.closing.delete(runId));
    this.closing.set(runId, closed);
    return closed;
  }

  private async close(entry: Promise<RunBrowser>): Promise<void> {
    const run = await entry.catch(() => null);
    if (!run) return;
    try {
      await run.context.close();
    } catch {
      // The browser went away; the context went with it.
    } finally {
      this.free();
    }
  }

  private async open(signal: AbortSignal, options: ContextOptions): Promise<RunBrowser> {
    await this.slot(signal);
    try {
      const browser = await this.pool.browser();
      if (signal.aborted) throw new Error(CANCELLED);
      const context = await newBrowserContext(browser, options);
      const run: RunBrowser = { context, pages: [], activePage: undefined as unknown as Page };
      context.on('page', (page) => {
        run.pages.push(page);
        page.on('close', () => {
          run.pages = run.pages.filter((p) => p !== page);
          if (run.activePage === page && run.pages[0]) run.activePage = run.pages[0];
        });
      });
      try {
        run.activePage = await context.newPage();
      } catch (err) {
        // Don't leave a context with no page open; its slot is freed below.
        await context.close().catch(() => {});
        throw err;
      }
      return run;
    } catch (err) {
      this.free();
      throw err;
    }
  }

  // Waits, first come first served, until fewer than max contexts are open.
  private slot(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.reject(new Error(CANCELLED));
    if (this.held < this.max && this.waiters.length === 0) {
      this.held += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject, signal };
      const onAbort = () => {
        const at = this.waiters.indexOf(waiter);
        if (at !== -1) this.waiters.splice(at, 1);
        reject(new Error(CANCELLED));
      };
      waiter.resolve = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(waiter);
    });
  }

  private free(): void {
    const next = this.waiters.shift();
    if (next)
      next.resolve(); // the slot passes straight to the next run
    else this.held = Math.max(0, this.held - 1);
  }
}
