import type { InputGate, LiveInput } from './recording-live-view.ts';

export type Point = { x: number; y: number };
// Replays one input; `from` is where the pointer already is, if known.
export type ApplyInput = (input: LiveInput, from: Point | undefined) => Promise<void>;

type Mouse = Extract<LiveInput, { type: 'mouse' }>;
const isMouse = (input: LiveInput | undefined): input is Mouse => input?.type === 'mouse';

// A live view's input, replayed one at a time and in order. Chromium takes about a frame per
// replayed event while a mouse and a trackpad each send ~60 a second, so input still waiting is
// merged (input already being replayed is never touched):
// - a waiting move is dropped when the next mouse input arrives, since every mouse input moves
//   the pointer to its own point first;
// - waiting scroll ticks at the same point become one scroll of their total.
// Keys, text, presses and releases are never merged or dropped.
export class InputQueue {
  private readonly apply: ApplyInput;
  private readonly waiting: { input: LiveInput; allowed: InputGate }[] = [];
  private pointer: Point | undefined;
  private draining: Promise<void> | undefined;

  constructor(apply: ApplyInput) {
    this.apply = apply;
  }

  // `allowed` is the sending viewer's check; a merged input keeps the newest sender's.
  push(input: LiveInput, allowed: InputGate): void {
    const last = this.waiting.at(-1)?.input;
    if (isMouse(last) && isMouse(input)) {
      if (last.action === 'move') {
        this.waiting[this.waiting.length - 1] = { input, allowed };
        this.start();
        return;
      }
      if (last.action === 'wheel' && input.action === 'wheel' && sameSpot(last, input)) {
        this.waiting[this.waiting.length - 1] = {
          input: {
            ...input,
            deltaX: (last.deltaX ?? 0) + (input.deltaX ?? 0),
            deltaY: (last.deltaY ?? 0) + (input.deltaY ?? 0),
          },
          allowed,
        };
        this.start();
        return;
      }
    }
    this.waiting.push({ input, allowed });
    this.start();
  }

  // Resolves once everything pushed so far has been replayed or dropped.
  async idle(): Promise<void> {
    while (this.draining) await this.draining;
  }

  private start(): void {
    this.draining ??= this.drain().finally(() => {
      this.draining = undefined;
    });
  }

  private async drain(): Promise<void> {
    for (let next = this.waiting.shift(); next; next = this.waiting.shift()) {
      const { input, allowed } = next;
      try {
        if (!(await allowed())) continue;
        await this.apply(input, this.pointer);
        if (isMouse(input)) this.pointer = { x: input.x, y: input.y };
      } catch {
        // an unknown key, or the page closed: the input is dropped
      }
    }
  }
}

const sameSpot = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
