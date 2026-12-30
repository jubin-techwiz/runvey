import type { ApiDraftCall, PreviewCallResult } from '@runvey/contracts';
import { ArrowDown, ArrowUp, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils.ts';
import { Button } from '@/ui/button.tsx';

const HIDDEN: Record<NonNullable<ApiDraftCall['hiddenReason']>, string> = {
  analytics: 'analytics',
  asset: 'asset or page',
  preflight: 'CORS preflight',
  duplicate: 'duplicate',
  'other-host': 'another host',
  'non-http': 'not HTTP',
};

export function resultText(r: PreviewCallResult): string {
  switch (r.state) {
    case 'passed':
      return 'Passed';
    case 'failed':
      return r.hint === 'needs-login' ? 'Failed: it probably needs the sign-in call' : 'Failed';
    case 'error':
      return `Error${r.reason ? `: ${r.reason}` : ''}`;
    case 'waiting':
      return 'Not sent: an earlier call it needs did not pass';
    case 'not-run':
      return r.reason?.startsWith('Changes data')
        ? 'Not sent: changes data'
        : `Not sent${r.reason ? `: ${r.reason}` : ''}`;
  }
}

const TONE: Record<PreviewCallResult['state'], string> = {
  passed: 'text-success',
  failed: 'text-danger',
  error: 'text-warning',
  waiting: 'text-muted-text',
  'not-run': 'text-muted-text',
};

type Group = { key: string; label: string; calls: ApiDraftCall[] };

// Calls grouped by the action that caused them, in order. Consecutive calls of one action form
// one group; reordering can split a group.
function groupsOf(calls: ApiDraftCall[]): Group[] {
  const out: Group[] = [];
  for (const c of calls) {
    const last = out.at(-1);
    if (last && last.key === c.group.key) last.calls.push(c);
    else out.push({ key: c.group.key, label: c.group.label, calls: [c] });
  }
  return out;
}

export function CallList({
  calls,
  selectedId,
  warned,
  results,
  onSelect,
  onToggle,
  onRestore,
  onMove,
}: {
  calls: ApiDraftCall[];
  selectedId: string | null;
  warned: Set<string>;
  results: Map<string, PreviewCallResult>;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
  onRestore: (id: string) => void;
  onMove: (id: string, to: number) => void;
}) {
  return (
    <ol aria-label="API calls" className="grid content-start gap-3">
      {groupsOf(calls).map((g, gi) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a group key can repeat after a reorder
        <li key={`${g.key}-${gi}`}>
          <fieldset aria-label={g.label} className="m-0 grid min-w-0 gap-1 border-0 p-0">
            <h3 className="text-xs font-medium text-muted-text">{g.label}</h3>
            <ol className="grid gap-1">
              {g.calls.map((c) => {
                const at = calls.indexOf(c);
                const result = results.get(c.id);
                return (
                  <li
                    key={c.id}
                    data-call={c.name}
                    aria-label={`${c.name}, ${c.method} ${c.path}`}
                    className={cn(
                      'flex items-start gap-2 rounded-md border px-2 py-1.5 text-sm',
                      c.id === selectedId ? 'border-focus bg-surface' : 'border-border',
                      !c.include && 'opacity-80',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="mt-1 size-4 accent-primary"
                      aria-label={`Include ${c.name}`}
                      checked={c.include}
                      onChange={() => onToggle(c.id)}
                    />
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <button
                        type="button"
                        onClick={() => onSelect(c.id)}
                        className="truncate text-left font-medium outline-none hover:underline focus-visible:underline"
                      >
                        {c.name}
                      </button>
                      <span className="truncate font-mono text-xs text-muted-text">
                        {c.method} {c.path}
                        {c.recordedStatus ? ` · recorded ${c.recordedStatus}` : ''}
                      </span>
                      {c.hiddenReason ? (
                        <span className="flex items-center gap-2 text-xs text-muted-text">
                          <span>Hidden: {HIDDEN[c.hiddenReason]}</span>
                          <Button
                            variant="link"
                            size="sm"
                            className="h-auto p-0 text-xs"
                            aria-label={`Show ${c.name}`}
                            onClick={() => onRestore(c.id)}
                          >
                            Show
                          </Button>
                        </span>
                      ) : null}
                      {c.note ? <span className="text-xs text-muted-text">{c.note}</span> : null}
                      {warned.has(c.id) ? (
                        <span className="flex items-center gap-1 text-xs text-warning">
                          <TriangleAlert aria-hidden="true" className="size-3" />
                          Needs a value from a call that doesn't run before it
                        </span>
                      ) : null}
                      {result ? (
                        <span className={cn('text-xs font-medium', TONE[result.state])}>
                          {resultText(result)}
                        </span>
                      ) : null}
                    </span>
                    <span className="flex shrink-0">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-label={`Move ${c.name} up`}
                        disabled={at === 0}
                        onClick={() => onMove(c.id, at - 1)}
                      >
                        <ArrowUp aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-label={`Move ${c.name} down`}
                        disabled={at === calls.length - 1}
                        onClick={() => onMove(c.id, at + 1)}
                      >
                        <ArrowDown aria-hidden="true" />
                      </Button>
                    </span>
                  </li>
                );
              })}
            </ol>
          </fieldset>
        </li>
      ))}
    </ol>
  );
}
