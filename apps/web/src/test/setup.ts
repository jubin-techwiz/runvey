import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { setCurrentWorkspace } from '@/api/client.ts';
import { clearToasts } from '@/components/Toaster.tsx';
import { installFakeApi } from './fake-api.ts';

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
  if (typeof window !== 'undefined') installFakeApi();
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
