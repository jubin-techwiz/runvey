import type * as React from 'react';
import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils.ts';
import { type LiveInput, type LiveState, useLiveSocket } from './use-live-socket.ts';

// The browser's fixed viewport; frames are drawn at this size and scaled by CSS.
const WIDTH = 1280;
const HEIGHT = 800;

const MESSAGES: Record<LiveState['status'], string | null> = {
  connecting: 'Connecting…',
  waiting: 'Waiting for the browser…',
  live: null,
  reconnecting: null,
  ended: 'The live view has ended.',
  unavailable: "This live view isn't available.",
  'signed-out': 'Sign in again to watch.',
};

const BUTTONS = ['left', 'middle', 'right'] as const;

// A live picture of a run's or recording's browser. Read-only for runs; for a recording
// (interactive) the person's mouse, keys and pasted text go to the page.
export function LiveView({ url, interactive }: { url: string; interactive: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draw = (frame: Blob) => {
    const canvas = canvasRef.current;
    if (!canvas || typeof createImageBitmap !== 'function') return;
    void createImageBitmap(frame)
      .then((bitmap) => {
        canvas.getContext('2d')?.drawImage(bitmap, 0, 0, WIDTH, HEIGHT);
        bitmap.close();
      })
      .catch(() => {});
  };
  const { state, send } = useLiveSocket(url, draw);
  const sendRef = useRef(send);
  sendRef.current = send;

  // The wheel listener can't be passive: the page scrolls, not this one. A trackpad sends a tick
  // every few milliseconds; the ticks of one frame go as one scroll of their total.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !interactive) return;
    let pending: { x: number; y: number; deltaX: number; deltaY: number } | undefined;
    let frame = 0;
    const flush = () => {
      frame = 0;
      if (pending) sendRef.current({ type: 'mouse', action: 'wheel', ...pending });
      pending = undefined;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      pending = {
        ...point(canvas, e),
        deltaX: (pending?.deltaX ?? 0) + e.deltaX,
        deltaY: (pending?.deltaY ?? 0) + e.deltaY,
      };
      frame ||= requestAnimationFrame(flush);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      canvas.removeEventListener('wheel', onWheel);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [interactive]);

  const message =
    state.status === 'reconnecting'
      ? `Reconnecting in ${state.retryInS} s…`
      : MESSAGES[state.status];
  const name = state.pageUrl ? `Live view of ${state.pageUrl}` : 'Live view';
  const moving = useRef(false);
  const mouse = (action: 'down' | 'up' | 'move') => (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (action === 'down') e.currentTarget.focus();
    if (action === 'move') {
      // At most one move per frame.
      if (moving.current) return;
      moving.current = true;
      requestAnimationFrame(() => {
        moving.current = false;
      });
    }
    const button = BUTTONS[e.button] ?? 'left';
    send({
      type: 'mouse',
      action,
      ...point(e.currentTarget, e),
      ...(action === 'move' ? {} : { button }),
    });
  };
  const key = (action: 'down' | 'up') => (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    // Tab leaves the live view, so the keyboard is never trapped in it.
    if (e.key === 'Tab') return;
    e.preventDefault();
    // A printable key goes as text, so the page gets the character the person typed.
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (action === 'down') send({ type: 'text', text: e.key });
      return;
    }
    send({ type: 'key', action, key: e.key.slice(0, 32), code: e.code.slice(0, 32) });
  };

  return (
    // grid-cols-1 caps the column at the space it has (minmax(0, 1fr)); an auto column would
    // grow with the page address below, and the picture with it.
    <section aria-label="Live view" className="grid min-w-0 grid-cols-1 gap-2">
      <div className="relative overflow-hidden rounded-md border border-border bg-surface">
        <canvas
          ref={canvasRef}
          width={WIDTH}
          height={HEIGHT}
          role="img"
          aria-label={name}
          tabIndex={interactive ? 0 : undefined}
          className={cn(
            'block aspect-[1280/800] w-full outline-none',
            interactive && 'cursor-crosshair focus-visible:ring-[3px] focus-visible:ring-ring/50',
          )}
          {...(interactive
            ? {
                onPointerDown: mouse('down'),
                onPointerUp: mouse('up'),
                onPointerMove: mouse('move'),
                onKeyDown: key('down'),
                onKeyUp: key('up'),
                onPaste: (e: React.ClipboardEvent<HTMLCanvasElement>) => {
                  const text = e.clipboardData.getData('text').slice(0, 1000);
                  if (text) send({ type: 'text', text });
                },
                onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
              }
            : {})}
        />
        {message ? (
          <p
            role="status"
            className="absolute inset-0 grid place-items-center bg-background/80 text-sm text-muted-text"
          >
            {message}
          </p>
        ) : null}
      </div>
      <p className="flex flex-wrap justify-between gap-2 text-xs text-muted-text">
        <span className="truncate font-mono">{state.pageUrl ?? ''}</span>
        <span>
          {interactive
            ? 'Click the picture to type into the page. Tab moves out. Drop-down lists open outside the picture: choose with the arrow keys.'
            : 'Watching only. Chromium · 1280×800'}
        </span>
      </p>
    </section>
  );
}

function point(canvas: HTMLCanvasElement, e: { clientX: number; clientY: number }) {
  const r = canvas.getBoundingClientRect();
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, Math.round(v)));
  return {
    x: clamp(r.width ? ((e.clientX - r.left) * WIDTH) / r.width : 0, WIDTH),
    y: clamp(r.height ? ((e.clientY - r.top) * HEIGHT) / r.height : 0, HEIGHT),
  };
}

export type { LiveInput };
