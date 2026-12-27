import type { HttpMethod } from '@runvey/contracts';
import { cn } from '@/lib/utils.ts';

// The method as text, tinted by kind: the word carries the meaning, colour only helps scanning.
const TONE: Record<string, string> = {
  GET: 'text-info',
  POST: 'text-success',
  PUT: 'text-warning',
  PATCH: 'text-warning',
  DELETE: 'text-danger',
};

export function MethodBadge({
  method,
  className,
}: {
  method: HttpMethod | string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-block w-14 shrink-0 font-mono text-xs font-semibold',
        TONE[method] ?? 'text-muted-text',
        className,
      )}
    >
      {method}
    </span>
  );
}
