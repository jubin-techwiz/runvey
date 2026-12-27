import type { LucideIcon } from 'lucide-react';
import { Button } from '@/ui/button.tsx';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip.tsx';

export const COMING_SOON = 'Available in an upcoming release';

// aria-disabled (not disabled) keeps the button focusable, so keyboard and
// screen-reader users can still reach it and hear why it does nothing yet.
export function ComingSoonAction({ label, icon: Icon }: { label: string; icon?: LucideIcon }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-disabled="true"
          className="cursor-not-allowed opacity-50 hover:bg-primary"
          onClick={(e) => e.preventDefault()}
        >
          {Icon ? <Icon aria-hidden="true" /> : null}
          {label}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{COMING_SOON}</TooltipContent>
    </Tooltip>
  );
}
