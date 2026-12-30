// A stand-in for EventSource in jsdom. Tests push server events with emit(); drop() mimics a lost
// connection that the browser reopens by itself (the real one resends Last-Event-ID).

export class FakeEventSource {
  static instances: FakeEventSource[] = [];
  static latest(): FakeEventSource {
    const last = FakeEventSource.instances.at(-1);
    if (!last) throw new Error('no EventSource was opened');
    return last;
  }

  readonly url: string;
  readyState = 0;
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;

  constructor(url: string | URL) {
    this.url = String(url);
    FakeEventSource.instances.push(this);
    queueMicrotask(() => {
      if (this.readyState === 2) return;
      this.readyState = 1;
      this.onopen?.(new Event('open'));
    });
  }

  emit(data: unknown, id?: number): void {
    if (this.readyState === 2) return;
    this.onmessage?.(
      new MessageEvent('message', {
        data: JSON.stringify(data),
        ...(id !== undefined ? { lastEventId: String(id) } : {}),
      }),
    );
  }

  // The connection broke; the browser is retrying (readyState CONNECTING).
  drop(): void {
    this.readyState = 0;
    this.onerror?.(new Event('error'));
    this.readyState = 1;
  }

  close(): void {
    this.readyState = 2;
  }

  get closed(): boolean {
    return this.readyState === 2;
  }

  addEventListener(): void {}
  removeEventListener(): void {}
}
