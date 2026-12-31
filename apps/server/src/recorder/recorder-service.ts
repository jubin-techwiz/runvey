import {
  maskTyped,
  PASSWORD_MASK,
  type RecordedEvent,
  type Recording,
  type RecordingEvent,
  type RecordingReview,
  type StartRecordingRequest,
} from '@runvey/contracts';
import type { BrowserContext, Frame, Page } from 'playwright-core';
import type { BrowserLogger, BrowserPool } from '../browser/browser-pool.ts';
import {
  NetworkRecorder,
  RECORDING_NETWORK_LIMIT,
  type RecordedEntry,
} from '../browser/network-recorder.ts';
import { newBrowserContext } from '../browser/run-sessions.ts';
import { conflict, notFound, unavailable } from '../errors.ts';

import type { OpenSession } from '../live/screencast.ts';
import { CapturedAction, captureScript, FLUSH_FUNCTION } from './capture-script.ts';
import { RecordingLiveView } from './recording-live-view.ts';
import { type RecordingEntry, RecordingStore } from './recording-store.ts';
import { buildRecordingReview, passwordNames } from './workflow-generator.ts';

// Recording a browser flow. Each recording has its own browser context (not a run's), in the
// server's one Chromium and behind the same egress proxy; the person drives it through the live
// view, and the capture script reports what they do. Stopping closes the browser and keeps what was
// captured (actions, screenshots, the network log) for the review until the recording is
// discarded or expires.

export const MAX_OPEN_RECORDINGS = 5;
export const RECORDING_MAX_AGE_MS = 3 * 60 * 60 * 1000;
const SWEEP_MS = 60_000;
const MAX_EVENTS = 1000;
const MAX_SHOTS = 100;
// Time for the page to draw itself before its screenshot.
const SHOT_DELAY_MS = 1500;
const START_TIMEOUT_MS = 30_000;

export type RecorderOptions = {
  // The clock expiry is measured with (tests move it).
  now?: () => number;
  maxOpen?: number;
  maxAgeMs?: number;
  openSession?: OpenSession;
};

export class RecorderService {
  private readonly pool: BrowserPool;
  private readonly environmentExists: (id: string) => Promise<boolean>;
  private readonly logger: BrowserLogger | undefined;
  private readonly now: () => number;
  private readonly maxOpen: number;
  private readonly maxAgeMs: number;
  private readonly openSession: OpenSession | undefined;
  private readonly store = new RecordingStore();
  // Starts that have a slot but no browser yet.
  private starting = 0;
  private sweeper: NodeJS.Timeout | undefined;

  constructor(
    deps: {
      pool: BrowserPool;
      // Whether the current workspace has this environment.
      environmentExists: (id: string) => Promise<boolean>;
      logger?: BrowserLogger;
    },
    opts: RecorderOptions = {},
  ) {
    this.pool = deps.pool;
    this.environmentExists = deps.environmentExists;
    this.logger = deps.logger;
    this.now = opts.now ?? Date.now;
    this.maxOpen = opts.maxOpen ?? MAX_OPEN_RECORDINGS;
    this.maxAgeMs = opts.maxAgeMs ?? RECORDING_MAX_AGE_MS;
    this.openSession = opts.openSession;
  }

  // Recordings holding a browser.
  get open(): number {
    return this.store.open;
  }

  async start(
    _userId: string,
    workspaceId: string,
    req: StartRecordingRequest,
  ): Promise<Recording> {
    // The same check the proxy makes, so a forbidden address is refused with a reason up front.
    await this.pool.netGuard.assertUrlResolvesSafely(req.startUrl);
    if (req.environmentId && !(await this.environmentExists(req.environmentId))) {
      throw notFound('No such environment.');
    }
    if (this.store.open + this.starting >= this.maxOpen) {
      throw conflict('Five recordings are already open. Stop one first.');
    }
    this.starting += 1;
    let context: BrowserContext | undefined;
    try {
      const browser = await this.pool.browser().catch((err: unknown) => {
        throw unavailable(err instanceof Error ? err.message : String(err));
      });
      context = await newBrowserContext(browser);
      const startedAt = this.now();
      const recording: Recording = {
        id: crypto.randomUUID(),
        startUrl: req.startUrl,
        environmentId: req.environmentId ?? null,
        status: 'recording',
        startedAt: new Date(startedAt).toISOString(),
        expiresAt: new Date(startedAt + this.maxAgeMs).toISOString(),
        events: [],
      };
      const binding = `__runveyCapture_${crypto.randomUUID().replaceAll('-', '')}`;
      const live = new RecordingLiveView(this.openSession ? { openSession: this.openSession } : {});
      const network = NetworkRecorder.for(context, { limit: RECORDING_NETWORK_LIMIT });
      await context.exposeBinding(binding, (_source, raw: unknown) => {
        const found = CapturedAction.safeParse(raw);
        if (found.success) this.captured(recording.id, found.data);
      });
      await context.addInitScript(captureScript(binding));
      const page = await context.newPage();
      const entry: RecordingEntry = {
        workspaceId,
        recording,
        typed: new Map(),
        shots: new Map(),
        network,
        browser: { context, page },
        live,
        listeners: new Set(),
      };
      this.store.add(entry);
      this.follow(entry, context, page);
      this.sweep();
      await page
        .goto(req.startUrl, { waitUntil: 'domcontentloaded', timeout: START_TIMEOUT_MS })
        .catch((err: unknown) =>
          this.logger?.warn({ err, recordingId: recording.id }, 'a recording did not load'),
        );
      return structuredClone(recording);
    } catch (err) {
      await context?.close().catch(() => {});
      throw err;
    } finally {
      this.starting -= 1;
    }
  }

  get(id: string): Recording {
    return structuredClone(this.entry(id).recording);
  }

  // Stops capturing and closes the browser; what was captured stays. Stopping twice is fine.
  async stop(id: string): Promise<Recording> {
    const entry = this.entry(id);
    if (entry.browser) {
      const { context } = entry.browser;
      // A text field that still has focus is recorded as it stands.
      await Promise.all(
        context.pages().map((p) =>
          p
            .evaluate((name) => {
              const g = globalThis as unknown as Record<string, (() => void) | undefined>;
              g[name]?.();
            }, FLUSH_FUNCTION)
            .catch(() => {}),
        ),
      );
      await entry.network?.flush();
      entry.recording.status = 'stopped';
      // The network log is kept: drafts read it after the browser has closed.
      await this.closeBrowser(entry);
      this.store.emit(entry, { type: 'stopped', recording: structuredClone(entry.recording) });
    }
    return structuredClone(entry.recording);
  }

  // The draft for the person to review: a browser step and the proposals, by rules. Password
  // values are used only to tell passwords apart; the review carries {{password}}, never a value.
  review(id: string): RecordingReview {
    const entry = this.entry(id);
    if (entry.recording.status !== 'stopped')
      throw conflict('Stop the recording before reviewing it.');
    return buildRecordingReview({
      recording: entry.recording,
      passwords: entry.typed,
      network: entry.network?.all() ?? [],
    });
  }

  // Marks an event removed; it keeps its number, so later events keep theirs.
  removeEvent(id: string, seq: number): RecordedEvent {
    const entry = this.entry(id);
    const event = entry.recording.events.find((e) => e.seq === seq);
    if (!event) throw notFound('No such recorded action.');
    event.removed = true;
    this.store.emit(entry, { type: 'event-updated', event: structuredClone(event) });
    return structuredClone(event);
  }

  async discard(id: string): Promise<void> {
    await this.end(this.entry(id), 'discarded');
  }

  screenshot(id: string, seq: number): Buffer {
    const shot = this.entry(id).shots.get(seq);
    if (!shot) throw notFound('No such screenshot.');
    return shot;
  }

  // The real value typed into a password field, for the draft. Never sent to the web app.
  typedValue(id: string, seq: number): string | undefined {
    return this.entry(id).typed.get(seq);
  }

  // The real value behind each of the review's password variables, by name (password,
  // password2, ...). For saving them to an environment; never sent to the web app.
  recordedSecrets(id: string): Map<string, string> {
    const entry = this.entry(id);
    if (entry.recording.status !== 'stopped')
      throw conflict('Stop the recording before saving its passwords.');
    const events = entry.recording.events.filter((e) => !e.removed);
    const out = new Map<string, string>();
    for (const [seq, name] of passwordNames(events, entry.typed)) {
      const value = entry.typed.get(seq);
      if (value !== undefined && !out.has(name)) out.set(name, value);
    }
    return out;
  }

  // What an API draft is made from: the events not removed, the network log, and every value
  // typed into the page (a password's real value too: the draft turns each into a secret).
  draftSource(id: string): {
    recording: Recording;
    network: RecordedEntry[];
    typedValues: string[];
  } {
    const entry = this.entry(id);
    if (entry.recording.status !== 'stopped')
      throw conflict('Stop the recording before making an API workflow from it.');
    const typedValues = entry.recording.events
      .filter((e) => !e.removed && (e.type === 'fill' || e.type === 'type'))
      .flatMap((e) => {
        const value = entry.typed.get(e.seq) ?? e.value;
        return value && value !== PASSWORD_MASK ? [value] : [];
      });
    return {
      recording: structuredClone(entry.recording),
      network: entry.network?.all() ?? [],
      typedValues,
    };
  }

  // Every request the recording's browser made, oldest first.
  networkLog(id: string): RecordedEntry[] {
    return this.entry(id).network?.all() ?? [];
  }

  liveView(id: string): RecordingLiveView {
    return this.entry(id).live;
  }

  // The recording's stream: what was already captured, then what happens next, until it stops or
  // closes.
  events(id: string): AsyncIterableIterator<RecordingEvent> {
    const entry = this.entry(id);
    const queue: RecordingEvent[] = entry.recording.events.map((event) => ({
      type: 'event-added' as const,
      event: structuredClone(event),
    }));
    let done = false;
    if (entry.recording.status === 'stopped') {
      queue.push({ type: 'stopped', recording: structuredClone(entry.recording) });
    }
    let wake: (() => void) | undefined;
    const listener = (event: RecordingEvent) => {
      queue.push(event);
      wake?.();
    };
    entry.listeners.add(listener);
    const finish = () => {
      done = true;
      entry.listeners.delete(listener);
      wake?.();
    };
    const iterator: AsyncIterableIterator<RecordingEvent> = {
      [Symbol.asyncIterator]: () => iterator,
      async next() {
        while (!done && queue.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          wake = undefined;
        }
        const event = queue.shift();
        if (!event) return { done: true, value: undefined };
        if (event.type === 'closed' || (event.type === 'stopped' && queue.length === 0)) finish();
        return { done: false, value: event };
      },
      async return() {
        finish();
        return { done: true, value: undefined };
      },
    };
    return iterator;
  }

  // Closes every recording: the server is shutting down.
  async close(): Promise<void> {
    clearInterval(this.sweeper);
    this.sweeper = undefined;
    await Promise.all(this.store.all().map((e) => this.end(e, 'browser-closed')));
  }

  private entry(id: string): RecordingEntry {
    const entry = this.store.find(id);
    if (!entry) throw notFound('No such recording.');
    return entry;
  }

  private captured(id: string, action: CapturedAction): void {
    const entry = this.store.byId(id);
    if (entry?.recording.status !== 'recording') return;
    const value = action.value;
    this.append(entry, {
      type: action.type,
      ...(action.selector ? { selector: action.selector } : {}),
      ...(action.fallbackSelectors.length ? { fallbackSelectors: action.fallbackSelectors } : {}),
      ...(value !== undefined ? { value } : {}),
      url: action.url,
      isPassword: action.isPassword === true,
    });
  }

  private append(
    entry: RecordingEntry,
    input: Omit<RecordedEvent, 'seq' | 'at' | 'removed' | 'screenshot'> & { isPassword?: boolean },
  ): RecordedEvent | undefined {
    const events = entry.recording.events;
    if (events.length >= MAX_EVENTS) return undefined;
    const { isPassword, ...fields } = input;
    const seq = events.length;
    const event: RecordedEvent = {
      ...fields,
      seq,
      at: Date.now(),
      removed: false,
      screenshot: false,
    };
    if (event.value !== undefined && isPassword) {
      entry.typed.set(seq, event.value);
      event.value = maskTyped(event.value, true);
    }
    events.push(event);
    this.store.emit(entry, { type: 'event-added', event: structuredClone(event) });
    return event;
  }

  // Watches the recording's browser: navigations of its first page, popups for the live view, and
  // the context going away.
  private follow(entry: RecordingEntry, context: BrowserContext, first: Page): void {
    entry.live.setPage(first);
    first.on('framenavigated', (frame: Frame) => {
      if (frame !== first.mainFrame()) return;
      const url = frame.url();
      if (!url || url === 'about:blank' || entry.recording.status !== 'recording') return;
      const last = entry.recording.events.at(-1);
      if (last?.type === 'navigate' && last.url === url) return;
      const event = this.append(entry, { type: 'navigate', url });
      if (event) setTimeout(() => void this.shoot(entry, event, first), SHOT_DELAY_MS).unref();
    });
    context.on('page', (page) => {
      entry.live.setPage(page);
      page.on('close', () => {
        const open = context.pages().filter((p) => !p.isClosed());
        const back = open.at(-1);
        if (back) entry.live.setPage(back);
      });
    });
    context.on('close', () => {
      // Chromium went away while recording; what was captured stays for the review.
      if (!entry.browser) return;
      entry.browser = undefined;
      entry.recording.status = 'stopped';
      void entry.live.dispose();
      this.store.emit(entry, { type: 'closed', reason: 'browser-closed' });
    });
  }

  private async shoot(entry: RecordingEntry, event: RecordedEvent, page: Page): Promise<void> {
    if (!entry.browser || page.isClosed() || entry.shots.size >= MAX_SHOTS) return;
    try {
      const jpeg = await page.screenshot({ type: 'jpeg', quality: 70, timeout: 5000 });
      if (!this.store.byId(entry.recording.id)) return;
      entry.shots.set(event.seq, jpeg);
      event.screenshot = true;
      this.store.emit(entry, { type: 'screenshot', seq: event.seq });
      this.store.emit(entry, { type: 'event-updated', event: structuredClone(event) });
    } catch {
      // the page moved on or closed: no screenshot for this one
    }
  }

  private async closeBrowser(entry: RecordingEntry): Promise<void> {
    const browser = entry.browser;
    entry.browser = undefined;
    await entry.live.dispose();
    await browser?.context.close().catch(() => {});
  }

  private async end(
    entry: RecordingEntry,
    reason: 'discarded' | 'expired' | 'browser-closed',
  ): Promise<void> {
    this.store.delete(entry.recording.id);
    await this.closeBrowser(entry);
    entry.network = undefined;
    entry.typed.clear();
    entry.shots.clear();
    this.store.emit(entry, { type: 'closed', reason });
    entry.listeners.clear();
  }

  // Closes recordings past their time, checked every minute while any exist.
  private sweep(): void {
    if (this.sweeper) return;
    this.sweeper = setInterval(() => {
      const now = this.now();
      const entries = this.store.all();
      for (const entry of entries) {
        if (Date.parse(entry.recording.expiresAt) <= now) {
          void this.end(entry, 'expired').catch((err: unknown) =>
            this.logger?.warn({ err }, 'could not close an expired recording'),
          );
        }
      }
      if (this.store.all().length === 0) {
        clearInterval(this.sweeper);
        this.sweeper = undefined;
      }
    }, SWEEP_MS);
    this.sweeper.unref();
  }
}
