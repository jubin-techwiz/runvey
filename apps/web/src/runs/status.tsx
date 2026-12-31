import type { RunStatus as RunStatusValue, StepStatus } from '@runvey/contracts';
import {
  Ban,
  CircleCheck,
  CircleDashed,
  CircleOff,
  CircleX,
  Clock,
  History,
  LoaderCircle,
  type LucideIcon,
  TriangleAlert,
} from 'lucide-react';
import { cn } from '@/lib/utils.ts';

// Every status is an icon and a word, never colour alone. Failed (an assertion did not hold) is
// red with a crossed circle; Error (it could not run) is amber with a triangle. "Off" is a
// disabled step, which is not the same as one skipped after a failure.
// "Reused" is a step a continued run took from the run it continued, without sending it again.
export type ShownStatus = RunStatusValue | StepStatus | 'off' | 'reused';

const STATUS: Record<ShownStatus, { label: string; icon: LucideIcon; tone: string }> = {
  queued: { label: 'Queued', icon: Clock, tone: 'text-muted-text' },
  running: { label: 'Running', icon: LoaderCircle, tone: 'text-info' },
  passed: { label: 'Passed', icon: CircleCheck, tone: 'text-success' },
  failed: { label: 'Failed', icon: CircleX, tone: 'text-danger' },
  error: { label: 'Error', icon: TriangleAlert, tone: 'text-warning' },
  cancelled: { label: 'Cancelled', icon: Ban, tone: 'text-muted-text' },
  skipped: { label: 'Skipped', icon: CircleDashed, tone: 'text-muted-text' },
  off: { label: 'Off', icon: CircleOff, tone: 'text-muted-text' },
  reused: { label: 'Reused', icon: History, tone: 'text-info' },
};

export const statusLabel = (status: ShownStatus): string => STATUS[status].label;

export function RunStatus({
  status,
  className,
  iconOnly = false,
}: {
  status: ShownStatus;
  className?: string;
  // The label is still read out; it is only hidden visually.
  iconOnly?: boolean;
}) {
  const { label, icon: Icon, tone } = STATUS[status];
  return (
    <span className={cn('inline-flex items-center gap-1.5', tone, className)}>
      <Icon
        aria-hidden="true"
        className={cn('size-4 shrink-0', status === 'running' && 'motion-safe:animate-spin')}
      />
      <span className={iconOnly ? 'sr-only' : 'font-medium'}>{label}</span>
    </span>
  );
}
