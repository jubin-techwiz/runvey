import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { setCurrentWorkspace } from '@/api/client.ts';
import { clearToasts } from '@/components/Toaster.tsx';
import { installFakeApi } from './fake-api.ts';
import { FakeEventSource } from './fake-event-source.ts';
import { FakeWebSocket } from './fake-web-socket.ts';

// Monaco needs a real browser (layout, workers); tests get the text in a plain element. The
// real editor is checked in the browser by the e2e suite.
vi.mock('@/apis/MonacoViewer.tsx', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ value, label }: { value: string; label: string }) =>
      createElement('pre', { 'aria-label': label, 'data-readonly': 'true' }, value),
  };
});

vi.mock('@/workflows/history/VersionDiff.tsx', async () => {
  const { createElement, Fragment } = await import('react');
  type Props = { original: string; modified: string; originalLabel: string; modifiedLabel: string };
  return {
    default: ({ original, modified, originalLabel, modifiedLabel }: Props) =>
      createElement(
        Fragment,
        null,
        createElement('pre', { 'aria-label': originalLabel }, original),
        createElement('pre', { 'aria-label': modifiedLabel }, modified),
      ),
  };
});

// Diff Studio's editable diff editor: two text boxes in tests.
vi.mock('@/tools/diff/DiffEditor.tsx', async () => {
  const { createElement, Fragment } = await import('react');
  type Props = {
    original: string;
    modified: string;
    originalLabel: string;
    modifiedLabel: string;
    readOnly?: boolean;
    onChange?: (side: 'original' | 'modified', text: string) => void;
  };
  return {
    default: (p: Props) =>
      createElement(
        Fragment,
        null,
        ...(['original', 'modified'] as const).map((side) =>
          createElement('textarea', {
            key: side,
            'aria-label': side === 'original' ? p.originalLabel : p.modifiedLabel,
            value: side === 'original' ? p.original : p.modified,
            readOnly: p.readOnly ?? false,
            onChange: (e: { target: { value: string } }) => p.onChange?.(side, e.target.value),
          }),
        ),
      ),
  };
});

// jsdom lacks the layout APIs that cmdk, Radix and React Flow call; stub them for tests only.
// React Flow shows a node once it has been measured, so the observer reports each element as it
// starts watching it, and sizes come from inline styles (React Flow's testing guide).
if (typeof window !== 'undefined') {
  window.ResizeObserver ??= class {
    private readonly callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
    }
    observe(target: Element) {
      const rect = target.getBoundingClientRect();
      const size = [{ inlineSize: rect.width, blockSize: rect.height }];
      const entry = { target, contentRect: rect, borderBoxSize: size, contentBoxSize: size };
      queueMicrotask(() => this.callback([entry as unknown as ResizeObserverEntry], this));
    }
    unobserve() {}
    disconnect() {}
  };
  window.DOMMatrixReadOnly ??= class {
    m22: number;
    constructor(transform?: string) {
      const scale = transform?.match(/scale\(([\d.]+)\)/)?.[1];
      this.m22 = scale !== undefined ? Number(scale) : 1;
    }
  } as unknown as typeof DOMMatrixReadOnly;
  Object.defineProperties(HTMLElement.prototype, {
    offsetHeight: {
      configurable: true,
      get(this: HTMLElement) {
        return Number.parseFloat(this.style.height) || 1;
      },
    },
    offsetWidth: {
      configurable: true,
      get(this: HTMLElement) {
        return Number.parseFloat(this.style.width) || 1;
      },
    },
  });
  (SVGElement.prototype as unknown as { getBBox: () => DOMRect }).getBBox ??= () =>
    ({ x: 0, y: 0, width: 0, height: 0 }) as DOMRect;
  Element.prototype.scrollIntoView ??= () => {};
}

// Every test talks to a fake API (a signed-in owner, empty workspace) unless it installs its own.
beforeEach(() => {
  if (typeof window === 'undefined') return;
  installFakeApi();
  FakeEventSource.instances = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
  setCurrentWorkspace(null);
  clearToasts();
  if (typeof document === 'undefined') return;
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});
