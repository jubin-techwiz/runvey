import type { Page } from 'playwright-core';
import type { RawData, WebSocket } from 'ws';
import { z } from 'zod';
import { VIEWPORT } from '../browser/run-sessions.ts';
import { HttpError } from '../errors.ts';
import type { LiveSource } from '../live/live-socket.ts';
import { type OpenSession, Screencast } from '../live/screencast.ts';
import type { RecorderService } from './recorder-service.ts';

// A recording's live view: the page's screencast, plus the person's mouse and keyboard, applied to
// the page as real input (Playwright's mouse and keyboard, which the capture script sees like any
// other input). Each message is checked and dropped if it isn't one of these; input is applied
// only while the viewer is still allowed to drive the recording, and in the order it was sent.

const X = z.number().finite().min(0).max(VIEWPORT.width);
const Y = z.number().finite().min(0).max(VIEWPORT.height);
const Delta = z.number().finite().min(-10_000).max(10_000);

export const LiveInput = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('mouse'),
    action: z.enum(['down', 'up', 'move', 'wheel']),
    x: X,
    y: Y,
    button: z.enum(['left', 'middle', 'right']).optional(),
    deltaX: Delta.optional(),
    deltaY: Delta.optional(),
  }),
  z.object({
    type: z.literal('key'),
    action: z.enum(['down', 'up']),
    key: z.string().min(1).max(32),
    code: z.string().max(32),
  }),
  z.object({ type: z.literal('text'), text: z.string().min(1).max(1000) }),
]);
export type LiveInput = z.infer<typeof LiveInput>;

// Whether the viewer may still drive the recording (their session and access, checked again).
export type InputGate = () => Promise<boolean>;

function parse(data: RawData, isBinary: boolean): LiveInput | undefined {
  if (isBinary) return undefined;
  try {
    const found = LiveInput.safeParse(JSON.parse(String(data)));
    return found.success ? found.data : undefined;
  } catch {
    return undefined;
  }
}

export async function applyInput(page: Page, input: LiveInput): Promise<void> {
  if (input.type === 'text') return page.keyboard.insertText(input.text);
  if (input.type === 'key') {
    return input.action === 'down' ? page.keyboard.down(input.key) : page.keyboard.up(input.key);
  }
  await page.mouse.move(input.x, input.y);
  const button = input.button ?? 'left';
  if (input.action === 'down') await page.mouse.down({ button });
  else if (input.action === 'up') await page.mouse.up({ button });
  else if (input.action === 'wheel') await page.mouse.wheel(input.deltaX ?? 0, input.deltaY ?? 0);
}

export class RecordingLiveView {
  private readonly screencast: Screencast;
  private page: Page | undefined;
  private queue: Promise<void> = Promise.resolve();

  constructor(opts: { openSession?: OpenSession } = {}) {
    this.screencast = new Screencast(opts);
  }

  setPage(page: Page): void {
    this.page = page;
    void this.screencast.setPage(page);
  }

  subscribe(ws: WebSocket, allowed: InputGate): void {
    this.screencast.subscribe(ws);
    ws.on('message', (data, isBinary) => {
      const input = parse(data, isBinary);
      if (!input) return;
      this.queue = this.queue
        .then(async () => {
          const page = this.page;
          if (!page || page.isClosed() || !(await allowed())) return;
          await applyInput(page, input);
        })
        .catch(() => {}); // an unknown key, or the page closed: the input is dropped
    });
  }

  dispose(): Promise<void> {
    return this.screencast.dispose();
  }
}

// Recordings as the live socket sees them: `write` in the recording's workspace, live until it
// stops.
export function recordingLiveSource(recorder: RecorderService): LiveSource {
  return {
    level: 'write',
    async state(id) {
      try {
        return recorder.get(id).status === 'recording' ? 'live' : 'ended';
      } catch (err) {
        if (err instanceof HttpError && err.status === 404) return undefined;
        throw err;
      }
    },
    subscribe: (id, ws, allowed) => recorder.liveView(id).subscribe(ws, allowed),
  };
}
