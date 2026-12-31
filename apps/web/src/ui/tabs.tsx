import { Tabs as TabsPrimitive } from 'radix-ui';
import type * as React from 'react';
import { cn } from '@/lib/utils.ts';

const Tabs = TabsPrimitive.Root;

function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn('flex items-center gap-1 border-b border-border', className)}
      {...props}
    />
  );
}

// A tab only changes which panel shows, so it stays usable in a disabled fieldset (a viewer's
// read-only form), where a <button> would be disabled with the inputs. Radix gives it the role,
// focus and keys of a tab either way.
function TabsTrigger({
  className,
  children,
  asChild,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      asChild
      className={cn(
        '-mb-px inline-flex cursor-pointer select-none items-center whitespace-nowrap gap-1.5 border-b-2 border-transparent px-3 py-2 text-sm font-medium text-muted-text outline-none hover:text-text focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=active]:border-primary data-[state=active]:text-text',
        className,
      )}
      {...props}
    >
      {asChild ? children : <span>{children}</span>}
    </TabsPrimitive.Trigger>
  );
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn('outline-none', className)} {...props} />;
}

export { Tabs, TabsContent, TabsList, TabsTrigger };
