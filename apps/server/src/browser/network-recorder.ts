import type { BrowserConsoleEntry, BrowserNetworkEntry } from '@runvey/contracts';
import type { BrowserContext, ConsoleMessage, Request, Response } from 'playwright-core';

// What a run's browser context sent and logged, ported from Stitch. One recorder per context, so
// every browser step of a run adds to the same log; each step reports what happened after it
// started (mark/since). Bounded:
// - at most 200 network entries: when full, page assets go before API calls (fetch, xhr), and only
//   when every entry is an API call does the oldest go; both are counted;
// - bodies of text responses only (JSON, text, XML), and at most RAW_BODY_BYTES of each, so the
//   step can mask secrets before cutting to the 50 KB a run keeps;
// - cookie names only, never values;
// - at most 200 console entries per step, 2 KB each.

export const NETWORK_LIMIT = 200;
// A recording keeps more: a draft API workflow needs its first calls too.
export const RECORDING_NETWORK_LIMIT = 2000;
export const CONSOLE_LIMIT = 200;
export const CONSOLE_TEXT_BYTES = 2048;
export const RAW_BODY_BYTES = 64 * 1024;
const SKIP_BODY_BYTES = 10 * 1024 * 1024;

const API = new Set(['fetch', 'xhr']);
const ASSET =
  /\.(js|mjs|ts|css|map|woff2?|ttf|otf|png|jpe?g|gif|svg|webp|avif|ico)(\?|$)|\/@vite|\/node_modules\//i;
const TEXTUAL = /json|text|xml|javascript|x-www-form-urlencoded/i;
const COOKIE_ATTRIBUTES = /^(path|domain|expires|max-age|secure|httponly|samesite|partitioned)$/i;

export type RecordedEntry = BrowserNetworkEntry;
export type Mark = { at: number; console: number };

const cut = (text: string, bytes: number): { text: string; truncated: boolean } => {
  const buf = Buffer.from(text, 'utf8');
  return buf.length <= bytes
    ? { text, truncated: false }
    : { text: buf.subarray(0, bytes).toString('utf8'), truncated: true };
};

const cookieNames = (parts: string[]) => [
  ...new Set(
    parts
      .map((p) => (p.split('=')[0] ?? '').trim())
      .filter((n) => n !== '' && !COOKIE_ATTRIBUTES.test(n)),
  ),
];

// Cookie headers are left out: `cookies` keeps their names, and a value is a session.
const COOKIE_HEADER = /^(cookie|set-cookie)$/i;
const safeHeaders = (headers: Record<string, string>): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers))
    if (v && v.length <= 4096 && !COOKIE_HEADER.test(k)) out[k.toLowerCase()] = v;
  return out;
};

const LEVELS = new Set(['log', 'info', 'warn', 'error', 'debug']);

const recorders = new WeakMap<BrowserContext, NetworkRecorder>();

export class NetworkRecorder {
  private readonly entries: RecordedEntry[] = [];
  private readonly consoleLog: { at: number; entry: BrowserConsoleEntry }[] = [];
  private readonly sentAt = new WeakMap<Request, number>();
  private readonly pending = new Set<Promise<void>>();
  private stepStart = 0;
  private stepDropped = 0;
  // API calls pushed out of a full log, for drafts that would otherwise miss early calls.
  droppedApi = 0;

  static for(context: BrowserContext, opts: { limit?: number } = {}): NetworkRecorder {
    let recorder = recorders.get(context);
    if (!recorder) {
      recorder = new NetworkRecorder(context, opts.limit ?? NETWORK_LIMIT);
      recorders.set(context, recorder);
    }
    return recorder;
  }

  private readonly limit: number;

  private constructor(context: BrowserContext, limit: number) {
    this.limit = limit;
    context.on('request', (req) => this.sentAt.set(req, Date.now()));
    context.on('response', (res) => {
      const recording = this.record(res).catch(() => {});
      this.pending.add(recording);
      void recording.finally(() => this.pending.delete(recording));
    });
    context.on('console', (msg) => this.log(msg));
    context.on('weberror', (err) =>
      this.pushConsole({ level: 'error', text: err.error().message }),
    );
  }

  // Waits (at most maxMs) for responses whose bodies are still being read.
  async flush(maxMs = 2000): Promise<void> {
    if (this.pending.size === 0) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all([...this.pending]),
      new Promise<void>((r) => {
        timer = setTimeout(r, maxMs);
      }),
    ]);
    clearTimeout(timer);
  }

  // Starts a step: since() reports from here.
  mark(): Mark {
    this.stepStart = Date.now();
    this.stepDropped = 0;
    return { at: this.stepStart, console: this.consoleLog.length };
  }

  since(mark: Mark): {
    network: RecordedEntry[];
    dropped: number;
    console: BrowserConsoleEntry[];
  } {
    const network = this.entries
      .filter((e) => e.startedAt >= mark.at)
      .sort((a, b) => a.startedAt - b.startedAt);
    const consoleSince = this.consoleLog.filter((c) => c.at >= mark.at).map((c) => c.entry);
    return {
      network,
      dropped: this.stepDropped,
      console: consoleSince.slice(-CONSOLE_LIMIT),
    };
  }

  // Everything kept, oldest first.
  all(): RecordedEntry[] {
    return [...this.entries].sort((a, b) => a.startedAt - b.startedAt);
  }

  // The newest response whose address contains part.
  latest(part: string): RecordedEntry | undefined {
    let found: RecordedEntry | undefined;
    for (const e of this.entries) {
      if (e.url.includes(part) && (!found || e.startedAt >= found.startedAt)) found = e;
    }
    return found;
  }

  private log(msg: ConsoleMessage): void {
    const type = msg.type() === 'warning' ? 'warn' : msg.type();
    const level = (LEVELS.has(type) ? type : 'log') as BrowserConsoleEntry['level'];
    this.pushConsole({ level, text: msg.text() });
  }

  private pushConsole(entry: BrowserConsoleEntry): void {
    this.consoleLog.push({
      at: Date.now(),
      entry: { level: entry.level, text: cut(entry.text, CONSOLE_TEXT_BYTES).text },
    });
    // Only the latest step's entries are ever read; keep enough of them.
    if (this.consoleLog.length > CONSOLE_LIMIT * 2) this.consoleLog.splice(0, CONSOLE_LIMIT);
  }

  private async record(res: Response): Promise<void> {
    const req = res.request();
    const startedAt = this.sentAt.get(req) ?? Date.now();
    const url = res.url();
    const headers = await res.allHeaders().catch(() => res.headers());
    const entry: RecordedEntry = {
      url,
      method: req.method(),
      status: res.status(),
      requestHeaders: safeHeaders(req.headers()),
      responseHeaders: safeHeaders(res.headers()),
      timeMs: Math.max(0, Date.now() - startedAt),
      startedAt,
      resourceType: req.resourceType(),
    };
    const posted = req.postData();
    if (posted) {
      const body = cut(posted, RAW_BODY_BYTES);
      entry.requestBody = body.text;
      if (body.truncated) entry.requestTruncated = true;
    }
    const size = Number(headers['content-length'] ?? 0);
    if (
      !ASSET.test(url) &&
      TEXTUAL.test(headers['content-type'] ?? '') &&
      size <= SKIP_BODY_BYTES
    ) {
      try {
        const body = cut((await res.body()).toString('utf8'), RAW_BODY_BYTES);
        entry.responseBody = body.text;
        if (body.truncated) entry.responseTruncated = true;
      } catch {
        // A redirect, an aborted request, or a page that went away: no body.
      }
    }
    try {
      const sent = cookieNames(((await req.allHeaders()).cookie ?? '').split(';'));
      const set = cookieNames(
        (await res.headersArray())
          .filter((h) => h.name.toLowerCase() === 'set-cookie')
          .map((h) => h.value),
      );
      if (sent.length || set.length) entry.cookies = { sent, set };
    } catch {
      // Headers aren't available for some aborted requests.
    }
    this.push(entry);
  }

  private push(entry: RecordedEntry): void {
    this.entries.push(entry);
    while (this.entries.length > this.limit) {
      const asset = this.entries.findIndex((e) => !API.has(e.resourceType ?? ''));
      const [gone] = this.entries.splice(Math.max(asset, 0), 1);
      if (asset < 0) this.droppedApi += 1;
      if (gone && gone.startedAt >= this.stepStart) this.stepDropped += 1;
    }
  }
}
