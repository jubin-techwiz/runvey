import type { HomeSummary } from '@runvey/contracts';
import { Link } from '@tanstack/react-router';
import { Circle, CircleCheck } from 'lucide-react';

const STEPS = [
  { key: 'hasApi', label: 'Import an API', to: '/apis/import' },
  { key: 'hasTest', label: 'Create a test', to: '/tests' },
  { key: 'hasRun', label: 'Run it', to: '/tests' },
  { key: 'hasSchedule', label: 'Schedule it', to: '/automation/schedules/new' },
] as const;

export const checklistDone = (c: HomeSummary['checklist']) =>
  c.hasApi && c.hasTest && c.hasRun && c.hasSchedule;

// The first things to do, until they are done.
export function Checklist({ checklist }: { checklist: HomeSummary['checklist'] }) {
  const done = STEPS.filter((s) => checklist[s.key]).length;
  return (
    <section
      aria-label="Getting started"
      className="grid gap-3 rounded-lg border border-border p-4"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Getting started</h2>
        <span className="text-xs text-muted-text">
          {done} of {STEPS.length} done
        </span>
      </div>
      <ol className="grid gap-2 text-sm">
        {STEPS.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            {checklist[s.key] ? (
              <>
                <CircleCheck aria-hidden="true" className="size-4 text-success" />
                <span className="text-muted-text line-through">{s.label}</span>
                <span className="sr-only">Done</span>
              </>
            ) : (
              <>
                <Circle aria-hidden="true" className="size-4 text-muted-text" />
                <Link to={s.to} className="font-medium hover:underline">
                  {s.label}
                </Link>
              </>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
