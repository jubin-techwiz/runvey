import type { RunStep } from '@runvey/contracts';
import { Link } from '@tanstack/react-router';
import { formatDuration } from '@/lib/format.ts';
import { cn } from '@/lib/utils.ts';
import { attemptText } from './RunBar.tsx';
import { RunStatus, type ShownStatus } from './status.tsx';
import { pathKey, type RunStream } from './use-run-stream.ts';

export type TimelineItem = {
  path: number[];
  key: string;
  name: string;
  status: ShownStatus;
  durationMs: number | null;
  step: RunStep | null;
  note: string | null;
  children: TimelineItem[];
};

const FAILING: ShownStatus[] = ['failed', 'error'];

function fromStep(step: RunStep, parent: number[]): TimelineItem {
  const path = [...parent, step.index];
  const poll = step.poll ? `${step.poll.attempts} attempts` : null;
  return {
    path,
    key: pathKey(path),
    name: step.name,
    status: step.disabled ? 'off' : step.reused ? 'reused' : step.status,
    durationMs: step.durationMs,
    step,
    note: step.type === 'workflow' ? 'workflow' : poll,
    children: step.children.map((c) => fromStep(c, path)),
  };
}

// The stored steps, with what the live stream has said since laid over them.
export function timelineOf(steps: RunStep[], stream: RunStream | null): TimelineItem[] {
  const byKey = new Map<string, TimelineItem>();
  const walk = (items: TimelineItem[]) => {
    for (const item of items) {
      byKey.set(item.key, item);
      walk(item.children);
    }
  };
  const roots = steps.map((s) => fromStep(s, []));
  walk(roots);
  if (stream) {
    const keys = new Set([...stream.steps.keys(), ...stream.names.keys()]);
    for (const key of [...keys].sort((a, b) => a.split('.').length - b.split('.').length)) {
      const live = stream.steps.get(key);
      const path = key.split('.').map(Number);
      const progress = stream.progress.get(key);
      const item: TimelineItem =
        live && typeof live === 'object'
          ? fromStep(live, path.slice(0, -1))
          : {
              path,
              key,
              name: stream.names.get(key) ?? `Step ${(path.at(-1) ?? 0) + 1}`,
              status: live ?? 'queued',
              durationMs: null,
              step: null,
              note: progress ? attemptText(progress) : null,
              children: byKey.get(key)?.children ?? [],
            };
      const old = byKey.get(key);
      if (old) Object.assign(old, item);
      else {
        byKey.set(key, item);
        const parent = byKey.get(pathKey(path.slice(0, -1)));
        (path.length === 1 ? roots : (parent?.children ?? roots)).push(item);
      }
      walk(item.children);
    }
  }
  const sortTree = (items: TimelineItem[]) => {
    items.sort((a, b) => (a.path.at(-1) ?? 0) - (b.path.at(-1) ?? 0));
    for (const i of items) sortTree(i.children);
  };
  sortTree(roots);
  return roots;
}

// The deepest step that failed first: a nested workflow's failing step, not the workflow step.
export function firstFailing(items: TimelineItem[]): TimelineItem | null {
  for (const item of items) {
    if (!FAILING.includes(item.status)) continue;
    return firstFailing(item.children) ?? item;
  }
  return null;
}

export function findItem(items: TimelineItem[], key: string): TimelineItem | null {
  for (const item of items) {
    if (item.key === key) return item;
    const inner = findItem(item.children, key);
    if (inner) return inner;
  }
  return null;
}

// Every step of the run in order, nested steps indented under their workflow step.
export function RunTimeline({
  items,
  selected,
  onSelect,
  label = 'Steps',
  depth = 0,
}: {
  items: TimelineItem[];
  selected: string | null;
  onSelect: (key: string) => void;
  label?: string;
  depth?: number;
}) {
  return (
    <ol
      aria-label={label}
      className={cn('grid gap-0.5', depth > 0 && 'ml-5 border-l border-border pl-2')}
    >
      {items.map((item) => (
        <li key={item.key}>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-current={item.key === selected ? 'true' : undefined}
              onClick={() => onSelect(item.key)}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-surface-hover/60 focus-visible:ring-[3px] focus-visible:ring-ring/50',
                item.key === selected && 'bg-surface-hover',
              )}
            >
              <RunStatus
                status={item.status}
                iconOnly={
                  item.status !== 'running' &&
                  item.status !== 'off' &&
                  item.status !== 'skipped' &&
                  item.status !== 'reused'
                }
              />{' '}
              <span className="min-w-0 flex-1 truncate">
                {depth === 0 ? `${(item.path[0] ?? 0) + 1} · ` : ''}
                {item.name}
                {item.note ? <span className="text-muted-text"> · {item.note}</span> : null}
              </span>{' '}
              <span className="shrink-0 text-xs text-muted-text">
                {item.durationMs !== null && item.status !== 'skipped' && item.status !== 'off'
                  ? formatDuration(item.durationMs)
                  : null}
              </span>
            </button>
            {item.step?.reused ? (
              <Link
                to="/runs/$runId"
                params={{ runId: item.step.reused.runId }}
                className="shrink-0 text-xs text-info hover:underline"
              >
                Reused from run #{item.step.reused.runNumber}
              </Link>
            ) : null}
          </div>
          {item.children.length > 0 ? (
            <RunTimeline
              items={item.children}
              selected={selected}
              onSelect={onSelect}
              label={`Steps of ${item.name}`}
              depth={depth + 1}
            />
          ) : null}
        </li>
      ))}
    </ol>
  );
}
