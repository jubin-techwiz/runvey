import type { RecordedEvent } from '@runvey/contracts';
import { X } from 'lucide-react';
import { Button } from '@/ui/button.tsx';
import { ACTION_LABELS } from '@/workflows/browser/browser-draft.ts';

export const eventLabel = (e: RecordedEvent) =>
  `${ACTION_LABELS[e.type]} ${e.type === 'navigate' ? e.url : (e.selector ?? '')}`.trim();

// The actions captured so far, newest last. A removed one is left out of the list and the count;
// passwords show as dots because that is all the web app is sent.
export function ActionList({
  events,
  onRemove,
}: {
  events: RecordedEvent[];
  onRemove: (seq: number) => void;
}) {
  const shown = events.filter((e) => !e.removed);
  return (
    <div className="grid content-start gap-2">
      <ol aria-label="Recorded actions" className="grid max-h-[32rem] gap-1 overflow-y-auto">
        {shown.map((e, i) => (
          <li
            key={e.seq}
            data-action={eventLabel(e)}
            className="flex items-start gap-2 rounded-md border border-border px-2 py-1.5 text-sm"
          >
            <span className="w-5 shrink-0 text-right font-mono text-xs text-muted-text">
              {i + 1}
            </span>
            <span className="grid min-w-0 flex-1">
              <span className="font-medium">{ACTION_LABELS[e.type]}</span>
              <span className="truncate font-mono text-xs text-muted-text">
                {e.type === 'navigate' ? e.url : e.selector}
              </span>
              {e.value !== undefined && e.value !== '' ? (
                <span className="truncate font-mono text-xs">{e.value}</span>
              ) : null}
              {e.fallbackSelectors?.length ? (
                <span className="text-xs text-muted-text">
                  +{e.fallbackSelectors.length}{' '}
                  {e.fallbackSelectors.length === 1 ? 'fallback' : 'fallbacks'}
                </span>
              ) : null}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="Remove this action"
              onClick={() => onRemove(e.seq)}
            >
              <X aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ol>
      {shown.length === 0 ? (
        <p className="text-sm text-muted-text">
          Use the page in the live view. Each click, typed value and choice appears here.
        </p>
      ) : null}
    </div>
  );
}
