import {
  ArrowDown,
  ArrowUp,
  Braces,
  GripVertical,
  MousePointerClick,
  Route,
  Shuffle,
} from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils.ts';
import { RunStatus, type ShownStatus } from '@/runs/status.tsx';
import { browserSummary } from './browser/browser-draft.ts';
import { type StepDraft, type StepType, TRANSFORM_LABELS } from './step-draft.ts';

export const STEP_ICONS: Record<StepType, typeof Braces> = {
  api: Braces,
  transform: Shuffle,
  workflow: Route,
  browser: MousePointerClick,
};

export const STEP_TYPE_LABELS: Record<StepType, string> = {
  api: 'API request',
  transform: 'Transform',
  workflow: 'Run a workflow',
  browser: 'Browser',
};

export type StepState = { status: ShownStatus | null; note: string | null };

// One line about what a step does.
export function stepSummary(
  step: StepDraft,
  workflowName: (id: string) => string | undefined,
): string {
  switch (step.type) {
    case 'api': {
      const parts = [`${step.request.method} ${step.request.url}`];
      const names = step.extracts.map((e) => e.variable).filter(Boolean);
      if (names.length > 0) parts.push(`extracts ${names.join(', ')}`);
      if (step.poll) parts.push('polls until it passes');
      return parts.join(' · ');
    }
    case 'transform':
      return `Transform · ${TRANSFORM_LABELS[step.transform.op]}`;
    case 'workflow':
      return step.workflowId
        ? `Runs the workflow ${workflowName(step.workflowId) ?? 'that was deleted'}`
        : 'Pick the workflow to run';
    case 'browser':
      return browserSummary(step.browser);
  }
}

export const move = <T,>(list: T[], from: number, to: number): T[] => {
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
};

// The workflow's steps in order. Reorder by dragging the handle, or with the arrow buttons from
// the keyboard; a step that is off is skipped in runs and not counted.
export function StepList({
  steps,
  selectedId,
  onSelect,
  onChange,
  stateOf,
  workflowName,
  readOnly,
}: {
  steps: StepDraft[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onChange: (steps: StepDraft[]) => void;
  stateOf: (index: number) => StepState;
  workflowName: (id: string) => string | undefined;
  readOnly: boolean;
}) {
  const [dragging, setDragging] = useState<number | null>(null);
  if (steps.length === 0)
    return (
      <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-text">
        No steps yet. Add an API request to start.
      </p>
    );
  return (
    <ol aria-label="Steps" className="grid gap-1">
      {steps.map((step, i) => {
        const Icon = STEP_ICONS[step.type];
        const state = stateOf(i);
        const status: ShownStatus | null = !step.enabled ? 'off' : state.status;
        return (
          <li
            key={step.id}
            data-step-name={step.name}
            draggable={!readOnly}
            onDragStart={() => setDragging(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragging !== null && dragging !== i) onChange(move(steps, dragging, i));
              setDragging(null);
            }}
            onDragEnd={() => setDragging(null)}
            className={cn(
              'flex items-center gap-2 rounded-md border px-2 py-2 text-sm',
              step.id === selectedId ? 'border-focus bg-surface-hover/60' : 'border-border',
              !step.enabled && 'opacity-70',
              dragging === i && 'opacity-50',
            )}
          >
            {!readOnly ? (
              <GripVertical
                aria-hidden="true"
                className="size-4 shrink-0 cursor-grab text-muted-text"
              />
            ) : null}
            <span className="w-5 shrink-0 text-right font-mono text-xs text-muted-text">
              {i + 1}
            </span>
            <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-text" />
            <div className="grid min-w-0 flex-1">
              <button
                type="button"
                onClick={() => onSelect(step.id)}
                aria-current={step.id === selectedId ? 'true' : undefined}
                className="truncate text-left font-medium outline-none hover:underline focus-visible:underline"
              >
                {step.name}
              </button>
              <span className="truncate font-mono text-xs text-muted-text">
                {stepSummary(step, workflowName)}
              </span>
            </div>
            <span className="flex shrink-0 flex-col items-end text-xs">
              {status ? <RunStatus status={status} /> : null}
              {step.enabled && state.note ? (
                <span className="text-muted-text">{state.note}</span>
              ) : null}
            </span>
            {!readOnly ? (
              <span className="flex shrink-0 items-center">
                <button
                  type="button"
                  role="switch"
                  aria-checked={step.enabled}
                  aria-label={`${step.name} enabled`}
                  onClick={() =>
                    onChange(steps.map((s, j) => (j === i ? { ...s, enabled: !s.enabled } : s)))
                  }
                  className={cn(
                    'relative mx-1 h-4 w-7 rounded-full border border-border transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                    step.enabled ? 'bg-primary' : 'bg-surface',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'absolute top-0.5 size-2.5 rounded-full bg-background transition-[left]',
                      step.enabled ? 'left-3.5' : 'left-0.5',
                    )}
                  />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${step.name} up`}
                  disabled={i === 0}
                  onClick={() => onChange(move(steps, i, i - 1))}
                  className="rounded-sm p-1 text-muted-text hover:text-text disabled:opacity-30"
                >
                  <ArrowUp aria-hidden="true" className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${step.name} down`}
                  disabled={i === steps.length - 1}
                  onClick={() => onChange(move(steps, i, i + 1))}
                  className="rounded-sm p-1 text-muted-text hover:text-text disabled:opacity-30"
                >
                  <ArrowDown aria-hidden="true" className="size-3.5" />
                </button>
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
