import { ChevronDown, Server } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu.tsx';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip.tsx';

export function EnvironmentSwitcher() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Environment: No environment"
        className="flex h-9 items-center gap-1.5 rounded-md border px-2.5 text-sm hover:bg-surface-hover"
      >
        <Server className="size-3.5 text-muted-text" aria-hidden="true" />
        <span>No environment</span>
        <ChevronDown className="size-3.5 text-muted-text" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="font-normal text-muted-text">
          No environments yet
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <Tooltip>
          <TooltipTrigger asChild>
            <span>
              <DropdownMenuItem disabled>Manage environments</DropdownMenuItem>
            </span>
          </TooltipTrigger>
          <TooltipContent>Available once environments arrive</TooltipContent>
        </Tooltip>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
