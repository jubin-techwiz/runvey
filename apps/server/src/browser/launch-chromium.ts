import type { Browser, LaunchOptions } from 'playwright-core';

// The one place Runvey starts Chromium, so every browser gets the same protections:
//
// 1. Chromium's own sandbox. Playwright turns it off by default; Runvey opens arbitrary pages, so
//    a renderer exploit would otherwise run as the Runvey user. Inside Docker the sandbox needs
//    user namespaces, which deploy/seccomp-chromium.json allows. RUNVEY_BROWSER_SANDBOX:
//    auto (default) falls back to no sandbox with a loud warning when it can't start, on makes
//    that an error, off never uses it.
// 2. The egress proxy: every connection goes through it, and it applies the same address policy
//    as API requests to each hop, after resolving names (see security/egress-proxy.ts).
//    `<-loopback>` stops Chromium sending localhost and link-local traffic around the proxy, and
//    WebRTC may use no UDP path the proxy doesn't see.
//
// Headless only, always: there is no display in a container, and the live view replaces
// watching a local window.

export type SandboxMode = 'auto' | 'on' | 'off';

export type LaunchLogger = {
  warn(obj: object, msg: string): void;
};

export const CHROMIUM_MISSING =
  "Browser steps need Chromium, which isn't installed here. See docs/deployment/docker.md.";

export class BrowserUnavailable extends Error {
  readonly notInstalled: boolean;
  constructor(message: string, notInstalled: boolean) {
    super(message);
    this.name = 'BrowserUnavailable';
    this.notInstalled = notInstalled;
  }
}

const sandboxed = new WeakSet<Browser>();
// Set once the sandbox has failed in a way that says it can't run here, so later launches don't
// try (and fail) again.
let sandboxUnsupported = false;

export const isSandboxed = (browser: Browser): boolean => sandboxed.has(browser);

const SANDBOX_FAILURE =
  /sandbox|zygote|namespace|setuid|clone|unshare|seccomp|Operation not permitted|Permission denied/i;
const MISSING = /Executable doesn't exist|browserType\.launch: .*not found|Looks like Playwright/i;

const firstLine = (message: string) =>
  (
    message.split('\n').find((l) => /FATAL|sandbox|zygote|namespace/i.test(l)) ??
    message.split('\n')[0] ??
    message
  )
    .trim()
    .slice(0, 300);

type Chromium = { launch(options: LaunchOptions): Promise<Browser> };
const loadChromium = async (): Promise<Chromium> => (await import('playwright-core')).chromium;

export async function launchChromium(opts: {
  proxyUrl: string;
  sandbox: SandboxMode;
  logger: LaunchLogger;
}): Promise<Browser> {
  const chromium = await loadChromium();
  // channel 'chromium' runs the full browser in its new headless mode: the same engine people use,
  // and the binary chromium.executablePath() names, which the readiness check looks for.
  const base: LaunchOptions = {
    channel: 'chromium',
    headless: true,
    proxy: { server: opts.proxyUrl, bypass: '<-loopback>' },
    args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
  };
  const launch = async (withSandbox: boolean) => {
    try {
      const browser = await chromium.launch({ ...base, chromiumSandbox: withSandbox });
      if (withSandbox) sandboxed.add(browser);
      return browser;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (MISSING.test(message)) throw new BrowserUnavailable(CHROMIUM_MISSING, true);
      throw err;
    }
  };

  if (opts.sandbox === 'off' || (opts.sandbox === 'auto' && sandboxUnsupported)) {
    return launch(false);
  }
  try {
    return await launch(true);
  } catch (err) {
    if (opts.sandbox === 'on' || err instanceof BrowserUnavailable) throw err;
    // A sandbox that can't start often fails as a bare "browser has been closed", so the message
    // isn't trusted: if Chromium starts without the sandbox, the sandbox was the problem.
    let browser: Browser;
    try {
      browser = await launch(false);
    } catch {
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    if (SANDBOX_FAILURE.test(message)) sandboxUnsupported = true;
    opts.logger.warn(
      { reason: firstLine(message) },
      "Chromium's sandbox could not start here, so browsers run WITHOUT it: a compromised page could reach the Runvey process. " +
        'In Docker, use the provided compose file (it applies deploy/seccomp-chromium.json). Set RUNVEY_BROWSER_SANDBOX=off to silence this, or on to refuse to run without it.',
    );
    return browser;
  }
}
