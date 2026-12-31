import { Handle, type Node, type NodeProps, Position } from '@xyflow/react';
import { Ellipsis } from 'lucide-react';
import { createContext, useContext } from 'react';
import { cn } from '@/lib/utils.ts';
import { RunStatus, type ShownStatus } from '@/runs/status.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu.tsx';
import { STEP_ICONS, STEP_TYPE_LABELS, type StepState, stepSummary } from '../StepList.tsx';
import type { StepDraft } from '../step-draft.ts';

export type StepNodeType = Node<{ stepId: string }, 'step'>;

// What every box reads: the steps and what can be done to them. A context, so the canvas's
// nodes stay plain ids and positions.
export type CanvasActions = {
  steps: StepDraft[];
  selectedId: string | null;
  readOnly: boolean;
  stateOf: (index: number) => StepState;
  workflowName: (id: string) => string | undefined;
  onSelect: (id: string) => void;
  onMove: (index: number, by: -1 | 1) => void;
  onToggle: (index: number) => void;
  onRemove: (index: number) => void;
};
export const CanvasContext = createContext<CanvasActions | null>(null);

// One step as a box: its number, type, name, what it does and its last result. Lines start at the
// bottom dot and end at the top one.
export function StepNode({ data }: NodeProps<StepNodeType>) {
  const ctx = useContext(CanvasContext);
  if (!ctx) return null;
  const index = ctx.steps.findIndex((s) => s.id === data.stepId);
  const step = ctx.steps[index];
  if (!step) return null;
  const n = index + 1;
  const Icon = STEP_ICONS[step.type];
  const type = STEP_TYPE_LABELS[step.type];
  const state = ctx.stateOf(index);
  const status: ShownStatus | null = !step.enabled ? 'off' : state.status;
  const selected = step.id === ctx.selectedId;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a box of controls, named for screen readers
    <div
      role="group"
      aria-label={`Step ${n}: ${step.name} (${type})`}
      data-off={step.enabled ? undefined : 'true'}
      className={cn(
        'relative w-[300px] rounded-lg border bg-surface-raised text-sm text-text shadow-sm',
        selected ? 'border-focus ring-2 ring-focus/40' : 'border-border',
        !step.enabled && 'opacity-60',
      )}
    >
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={!ctx.readOnly}
        className="size-2.5! border-2! border-muted-text! bg-background!"
      />
      <button
        type="button"
        onClick={() => ctx.onSelect(step.id)}
        aria-pressed={selected}
        className="nodrag grid w-full gap-1 rounded-lg px-3 py-2.5 pr-11 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="flex items-center gap-1.5 text-xs text-muted-text">
          <Icon aria-hidden="true" className="size-3.5" />
          <span>{type}</span>
          <span aria-hidden="true">·</span>
          <span>Step {n}</span>
        </span>
        <span className="font-semibold">{step.name}</span>
        <span className="truncate font-mono text-xs text-muted-text">
          {stepSummary(step, ctx.workflowName)}
        </span>
        <span className="flex min-h-5 items-center gap-2 text-xs">
          {status ? <RunStatus status={status} /> : null}
          {step.enabled && state.note ? (
            <span className="text-muted-text">{state.note}</span>
          ) : null}
        </span>
      </button>
      {!ctx.readOnly ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`Actions for step ${n}, ${step.name}`}
                className="nodrag absolute top-2 right-2 rounded-md border border-border p-1 text-muted-text outline-none hover:bg-surface-hover hover:text-text focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <Ellipsis aria-hidden="true" className="size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="right">
              <DropdownMenuItem disabled={index === 0} onSelect={() => ctx.onMove(index, -1)}>
                Move up
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={index === ctx.steps.length - 1}
                onSelect={() => ctx.onMove(index, 1)}
              >
                Move down
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => ctx.onToggle(index)}>
                {step.enabled ? 'Turn off' : 'Turn on'}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => ctx.onRemove(index)}>
                Remove
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button
            type="button"
            role="switch"
            aria-checked={step.enabled}
            aria-label={`Step ${n} on`}
            onClick={() => ctx.onToggle(index)}
            // A 24 × 40 px target (WCAG 2.5.8) around a smaller track.
            className="nodrag group/switch absolute right-1 bottom-1 flex h-6 w-10 items-center justify-center rounded-full outline-none"
          >
            <span
              aria-hidden="true"
              className={cn(
                'relative h-4 w-7 rounded-full border border-border transition-colors group-focus-visible/switch:ring-[3px] group-focus-visible/switch:ring-ring/50',
                step.enabled ? 'bg-primary' : 'bg-surface',
              )}
            >
              <span
                className={cn(
                  'absolute top-0.5 size-2.5 rounded-full bg-background transition-[left]',
                  step.enabled ? 'left-3.5' : 'left-0.5',
                )}
              />
            </span>
          </button>
        </>
      ) : null}
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={!ctx.readOnly}
        className="size-2.5! border-2! border-muted-text! bg-background!"
      />
    </div>
  );
}
