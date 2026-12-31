import { ChevronDown } from 'lucide-react';
import type * as React from 'react';
import { cn } from '@/lib/utils.ts';

// A styled native <select>: the platform picker is the most accessible on every device.
function NativeSelect({ className, children, ...props }: React.ComponentProps<'select'>) {
  return (
    // min-w-0: a select is otherwise never narrower than its longest option, which widens the
    // column it sits in (the canvas inspector on a phone).
    <span className={cn('relative inline-flex w-full min-w-0', className)}>
      <select
        data-slot="native-select"
        className="h-9 w-full min-w-0 truncate appearance-none rounded-md border border-input bg-background py-1 pr-8 pl-3 text-sm text-text shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger"
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-text"
        aria-hidden="true"
      />
    </span>
  );
}

export { NativeSelect };
