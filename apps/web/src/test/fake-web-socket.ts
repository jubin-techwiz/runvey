// A stand-in for WebSocket in jsdom, for live views. Tests drive the server's side: open(),
// message() for JSON text, frame() for a binary picture, and serverClose(code).

export class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  static latest(): FakeWebSocket {
    const last = FakeWebSocket.instances.at(-1);
    if (!last) throw new Error('no WebSocket was opened');
    return last;
  }

  readonly url: string;
  readyState = FakeWebSocket.CONNECTING;
  binaryType: 'blob' | 'arraybuffer' = 'blob';
  readonly sent: unknown[] = [];
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;

  constructor(url: string | URL) {
    this.url = String(url);
    FakeWebSocket.instances.push(this);
  }

  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.(new Event('open'));
  }

  message(data: unknown): void {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(data) }));
  }

  frame(): void {
    this.onmessage?.(
      new MessageEvent('message', { data: new Blob(['jpeg'], { type: 'image/jpeg' }) }),
    );
  }

  serverClose(code: number): void {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.(new CloseEvent('close', { code }));
  }

  send(data: unknown): void {
    this.sent.push(typeof data === 'string' ? JSON.parse(data) : data);
  }

  close(): void {
    this.readyState = FakeWebSocket.CLOSED;
  }

  get closed(): boolean {
    return this.readyState === FakeWebSocket.CLOSED;
  }
}
