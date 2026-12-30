import fs from 'node:fs';
import type { Browser } from 'playwright-core';
import { type EgressProxy, startEgressProxy } from '../security/egress-proxy.ts';
import type { NetGuard } from '../security/net-guard.ts';
import {
  BrowserUnavailable,
  CHROMIUM_MISSING,
  launchChromium,
  type SandboxMode,
} from './launch-chromium.ts';

export { BrowserUnavailable, CHROMIUM_MISSING };

export type BrowserStatus = 'ready' | 'not-installed' | 'unavailable';

export type BrowserLogger = {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
};

// One Chromium process per server, started the first time a browser is needed and started again
// if it goes away. It owns the egress proxy its traffic goes through, which applies the server's
// address policy (RUNVEY_BLOCK_PRIVATE_NETWORKS, RUNVEY_ALLOWED_PRIVATE_HOSTS).
export class BrowserPool {
  private readonly guard: NetGuard;
  private readonly sandbox: SandboxMode;
  private readonly logger: BrowserLogger;
  private proxy: Promise<EgressProxy> | null = null;
  private launching: Promise<Browser> | null = null;
  private state: BrowserStatus = 'ready';
  private closed = false;

  constructor(opts: { guard: NetGuard; sandbox: SandboxMode; logger: BrowserLogger }) {
    this.guard = opts.guard;
    this.sandbox = opts.sandbox;
    this.logger = opts.logger;
  }

  // The policy the egress proxy enforces, for checks made before the browser goes anywhere.
  get netGuard(): NetGuard {
    return this.guard;
  }

  // What the readiness check reports; it never launches Chromium.
  status(): BrowserStatus {
    return this.state;
  }

  // Looks for Chromium without starting it (when it isn't running already).
  async refresh(): Promise<BrowserStatus> {
    if (this.launching || this.state === 'unavailable') return this.state;
    try {
      const { chromium } = await import('playwright-core');
      this.state = fs.existsSync(chromium.executablePath()) ? 'ready' : 'not-installed';
    } catch {
      this.state = 'not-installed';
    }
    return this.state;
  }

  browser(): Promise<Browser> {
    if (this.closed)
      return Promise.reject(new BrowserUnavailable('The browser was shut down.', false));
    if (this.launching) return this.launching;
    const launching = this.start();
    this.launching = launching;
    launching.catch(() => {
      if (this.launching === launching) this.launching = null;
    });
    return launching;
  }

  async close(): Promise<void> {
    this.closed = true;
    const launching = this.launching;
    this.launching = null;
    await launching?.then((b) => b.close()).catch(() => {});
    const proxy = this.proxy;
    this.proxy = null;
    await proxy?.then((p) => p.close()).catch(() => {});
  }

  private egress(): Promise<EgressProxy> {
    if (!this.proxy) {
      const proxy = startEgressProxy({
        guard: this.guard,
        strict: false,
        label: 'browser',
        onRefused: (target, reason) =>
          this.logger.warn({ target, reason }, 'Browser request refused'),
      });
      proxy.catch(() => {
        if (this.proxy === proxy) this.proxy = null;
      });
      this.proxy = proxy;
    }
    return this.proxy;
  }

  private async start(): Promise<Browser> {
    try {
      const proxy = await this.egress();
      const browser = await launchChromium({
        proxyUrl: proxy.url,
        sandbox: this.sandbox,
        logger: this.logger,
      });
      browser.on('disconnected', () => {
        if (this.launching && !this.closed) {
          this.logger.warn({}, 'Chromium went away; it starts again when next needed');
          this.launching = null;
        }
      });
      this.state = 'ready';
      return browser;
    } catch (err) {
      if (err instanceof BrowserUnavailable) {
        this.state = err.notInstalled ? 'not-installed' : 'unavailable';
        throw err;
      }
      this.state = 'unavailable';
      const reason = (err instanceof Error ? err.message : String(err)).split('\n')[0] ?? '';
      this.logger.error({ reason }, 'Chromium could not start');
      throw new BrowserUnavailable(
        `Runvey could not start Chromium: ${reason.slice(0, 300)}`,
        false,
      );
    }
  }
}
