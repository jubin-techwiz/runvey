import { useSyncExternalStore } from 'react';

// The newest What's new version the person has seen, so the Help button can show a dot until
// they open it. Only the version is kept: never anything typed into a tool.
const KEY = 'runvey.whatsNewSeen';
const listeners = new Set<() => void>();

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function markWhatsNewSeen(version: string): void {
  if (read() === version) return;
  try {
    localStorage.setItem(KEY, version);
  } catch {
    // Storage off (private mode): the dot comes back next time, which is harmless.
  }
  for (const l of listeners) l();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useWhatsNewSeen(): string | null {
  return useSyncExternalStore(subscribe, read, () => null);
}
