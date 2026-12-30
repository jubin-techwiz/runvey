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

// jsdom lacks the layout APIs that cmdk and Radix call; stub them for tests only.
if (typeof window !== 'undefined') {
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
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
