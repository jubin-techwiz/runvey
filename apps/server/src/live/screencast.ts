import type { CDPSession, Page } from 'playwright-core';
import type { WebSocket } from 'ws';

// A page's picture, streamed to the people watching it: Chromium's own screencast over CDP. It
// runs only while someone is watching, follows the page it's told is active (popups), and tells
// viewers when that page or its address changes. Frames are binary JPEG messages; everything else
// is a JSON text message.

export type OpenSession = (page: Page) => Promise<CDPSession>;

export const openCdpSession: OpenSession = (page) => page.context().newCDPSession(page);

const FRAMES = { format: 'jpeg', quality: 60, maxWidth: 1280, everyNthFrame: 2 } as const;
// A viewer that has this much unsent skips frames until it catches up (a slow link).
const MAX_BUFFERED_BYTES = 1024 * 1024;

export type LiveMessage = { type: 'waiting' } | { type: 'page'; url: string } | { type: 'ended' };

export const sendMessage = (ws: WebSocket, message: LiveMessage) => {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
};

const urlOf = (page: Page) => {
  try {
    return page.url();
  } catch {
    return '';
  }
};

export class Screencast {
  private readonly openSession: OpenSession;
  private readonly viewers = new Set<WebSocket>();
  private page: Page | undefined;
  private onNavigated: ((frame: unknown) => void) | undefined;
  // The page the screencast runs on, and its CDP session.
  private streaming: { page: Page; session: CDPSession } | undefined;
  // Starting and stopping happen one at a time, in order.
  private queue: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(opts: { openSession?: OpenSession } = {}) {
    this.openSession = opts.openSession ?? openCdpSession;
  }

  get watching(): number {
    return this.viewers.size;
  }

  subscribe(ws: WebSocket): void {
    if (this.disposed) {
      sendMessage(ws, { type: 'ended' });
      ws.close(1000);
      return;
    }
    this.viewers.add(ws);
    ws.once('close', () => this.unsubscribe(ws));
    if (this.page) sendMessage(ws, { type: 'page', url: urlOf(this.page) });
    this.sync();
  }

  unsubscribe(ws: WebSocket): void {
    if (this.viewers.delete(ws)) this.sync();
  }

  // The page viewers should see now. The same page again changes nothing.
  async setPage(page: Page): Promise<void> {
    if (this.disposed || page === this.page) return this.queue;
    if (this.page && this.onNavigated) this.page.off('framenavigated', this.onNavigated);
    this.page = page;
    this.onNavigated = (frame) => {
      if (frame === page.mainFrame()) this.broadcast({ type: 'page', url: urlOf(page) });
    };
    page.on('framenavigated', this.onNavigated);
    this.broadcast({ type: 'page', url: urlOf(page) });
    this.sync();
    return this.queue;
  }

  // The run ended: viewers are told and disconnected, and the screencast stops.
  async dispose(): Promise<void> {
    if (this.disposed) return this.queue;
    this.disposed = true;
    if (this.page && this.onNavigated) this.page.off('framenavigated', this.onNavigated);
    for (const ws of this.viewers) {
      sendMessage(ws, { type: 'ended' });
      ws.close(1000);
    }
    this.viewers.clear();
    this.sync();
    return this.queue;
  }

  private broadcast(message: LiveMessage): void {
    for (const ws of this.viewers) sendMessage(ws, message);
  }

  private sync(): void {
    this.queue = this.queue.then(() => this.reconcile()).catch(() => {});
  }

  // Brings the screencast in line with who is watching which page.
  private async reconcile(): Promise<void> {
    const want = !this.disposed && this.viewers.size > 0 && this.page && !this.page.isClosed();
    const target = want ? this.page : undefined;
    if (this.streaming && this.streaming.page !== target) await this.stop();
    if (target && !this.streaming) await this.start(target);
  }

  private async start(page: Page): Promise<void> {
    let session: CDPSession;
    try {
      session = await this.openSession(page);
    } catch {
      return; // the page closed meanwhile; the next setPage starts it again
    }
    this.streaming = { page, session };
    session.on('Page.screencastFrame', (frame) => {
      session.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
      if (this.streaming?.session !== session) return;
      const jpeg = Buffer.from(frame.data, 'base64');
      for (const ws of this.viewers) {
        if (ws.readyState === ws.OPEN && ws.bufferedAmount < MAX_BUFFERED_BYTES) ws.send(jpeg);
      }
    });
    await session.send('Page.startScreencast', FRAMES).catch(() => {});
  }

  private async stop(): Promise<void> {
    const current = this.streaming;
    this.streaming = undefined;
    if (!current) return;
    await current.session.send('Page.stopScreencast').catch(() => {});
    await current.session.detach().catch(() => {});
  }
}
