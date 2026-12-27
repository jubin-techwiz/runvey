import { TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils.ts';

// Marks a protected environment wherever it is in use: an icon and the word, never colour alone.
export function ProductionBadge({ className }: { className?: string }) {
  return (
    <span
      data-slot="production-badge"
      className={cn(
        'inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-danger px-2.5 text-xs font-semibold text-danger-foreground',
        className,
      )}
    >
      <TriangleAlert className="size-3.5" aria-hidden="true" />
      Production
    </span>
  );
}

// The same marker, small, for lists.
export function ProductionChip() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-danger/50 px-1.5 text-[11px] font-medium text-danger">
      <TriangleAlert className="size-3" aria-hidden="true" />
      Production
    </span>
  );
}
