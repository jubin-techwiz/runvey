import { X } from 'lucide-react';
import { useSyncExternalStore } from 'react';

// Short confirmations ("Invitation link copied"). The live region is always on the page, so
// screen readers announce each message as it is added; each one leaves after a few seconds.

type Toast = { id: number; message: string };

const SHOW_MS = 5000;
let toasts: readonly Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

export function dismissToast(id: number): void {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

// For tests: forget every message.
export function clearToasts(): void {
  toasts = [];
  emit();
}

export function toast(message: string): void {
  const id = nextId++;
  toasts = [...toasts.slice(-2), { id, message }];
  emit();
  setTimeout(() => dismissToast(id), SHOW_MS);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => toasts;

export function Toaster() {
  const items = useSyncExternalStore(subscribe, snapshot, snapshot);
  return (
    <section
      aria-label="Notifications"
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-80 max-w-[calc(100%-2rem)] flex-col gap-2"
    >
      {items.map((t) => (
        <div
          key={t.id}
          role="status"
          className="pointer-events-auto flex items-start gap-2 rounded-md border border-border bg-surface-raised px-3 py-2.5 text-sm text-text shadow-md"
        >
          <span className="flex-1">{t.message}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            aria-label="Dismiss"
            className="rounded-sm text-muted-text hover:text-text"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </section>
  );
}
