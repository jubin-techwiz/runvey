import type { HomeSummary } from '@runvey/contracts';
import { Link } from '@tanstack/react-router';
import { Circle, CircleCheck } from 'lucide-react';
import { COMING_SOON } from '@/components/ComingSoonAction.tsx';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip.tsx';

const STEPS = [
  { key: 'hasApi', label: 'Import an API', to: '/apis/import' },
  { key: 'hasTest', label: 'Create a test', to: '/tests' },
  { key: 'hasRun', label: 'Run it', to: '/tests' },
] as const;

export const checklistDone = (c: HomeSummary['checklist']) => c.hasApi && c.hasTest && c.hasRun;

// The first things to do, until they are done. Scheduling counts once Automation exists.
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
        <li className="flex items-center gap-2">
          <Circle aria-hidden="true" className="size-4 text-muted-text opacity-50" />
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-disabled="true"
                onClick={(e) => e.preventDefault()}
                className="cursor-not-allowed text-muted-text"
              >
                Schedule it
              </button>
            </TooltipTrigger>
            <TooltipContent>{COMING_SOON}</TooltipContent>
          </Tooltip>
          <span className="text-xs text-muted-text">Comes with Automation</span>
        </li>
      </ol>
    </section>
  );
}
