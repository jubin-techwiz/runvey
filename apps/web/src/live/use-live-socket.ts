import { useEffect, useRef, useState } from 'react';

// One live view's WebSocket: the server sends JPEG frames as binary messages and JSON text for
// everything else ({type: 'waiting'}, {type: 'page', url}, {type: 'ended'}). A connection that
// drops is opened again after 1, 2, 4, then every 8 s. Refusals don't retry: 4404 (not found,
// or not yours) and 4401 (signed out).

export type LiveStatus =
  'connecting' | 'waiting' | 'live' | 'reconnecting' | 'ended' | 'unavailable' | 'signed-out';

export type LiveState = { status: LiveStatus; pageUrl: string | null; retryInS: number | null };

// What a recording's live view sends: the person's mouse, keys and pasted text, in the
// browser's own 1280×800 coordinates.
export type LiveInput =
  | {
      type: 'mouse';
      action: 'down' | 'up' | 'move' | 'wheel';
      x: number;
      y: number;
      button?: 'left' | 'middle' | 'right';
      deltaX?: number;
      deltaY?: number;
    }
  | { type: 'key'; action: 'down' | 'up'; key: string; code: string }
  | { type: 'text'; text: string };

const CLOSE_NOT_FOUND = 4404;
const CLOSE_SIGNED_OUT = 4401;
const MAX_RETRY_MS = 8000;

export const socketUrl = (path: string) =>
  `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}${path}`;

export function useLiveSocket(
  path: string,
  onFrame: (frame: Blob) => void,
): { state: LiveState; send: (input: LiveInput) => void } {
  const [state, setState] = useState<LiveState>({
    status: 'connecting',
    pageUrl: null,
    retryInS: null,
  });
  const frameRef = useRef(onFrame);
  frameRef.current = onFrame;
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let stopped = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      const ws = new WebSocket(socketUrl(path));
      ws.binaryType = 'blob';
      socketRef.current = ws;
      setState((s) => ({ ...s, status: 'connecting', retryInS: null }));
      ws.onmessage = (e: MessageEvent) => {
        failures = 0;
        if (typeof e.data !== 'string') {
          setState((s) => (s.status === 'live' ? s : { ...s, status: 'live' }));
          frameRef.current(e.data as Blob);
          return;
        }
        let message: { type?: string; url?: string };
        try {
          message = JSON.parse(e.data) as typeof message;
        } catch {
          return;
        }
        if (message.type === 'waiting') setState((s) => ({ ...s, status: 'waiting' }));
        else if (message.type === 'page' && typeof message.url === 'string') {
          const url = message.url;
          setState((s) => ({ ...s, pageUrl: url }));
        } else if (message.type === 'ended') {
          stopped = true;
          setState((s) => ({ ...s, status: 'ended' }));
        }
      };
      ws.onclose = (e: CloseEvent) => {
        if (socketRef.current === ws) socketRef.current = null;
        if (stopped) return;
        if (e.code === CLOSE_NOT_FOUND || e.code === CLOSE_SIGNED_OUT || e.code === 1000) {
          stopped = true;
          const status: LiveStatus =
            e.code === CLOSE_NOT_FOUND
              ? 'unavailable'
              : e.code === CLOSE_SIGNED_OUT
                ? 'signed-out'
                : 'ended';
          setState((s) => ({ ...s, status, retryInS: null }));
          return;
        }
        const delay = Math.min(1000 * 2 ** failures, MAX_RETRY_MS);
        failures += 1;
        setState((s) => ({ ...s, status: 'reconnecting', retryInS: delay / 1000 }));
        timer = setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [path]);

  const send = (input: LiveInput) => {
    const ws = socketRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(input));
  };

  return { state, send };
}
