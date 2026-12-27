import { Link } from '@tanstack/react-router';
import { ChevronDown, Server, Settings2 } from 'lucide-react';
import { useEnvironments } from '@/api/queries.ts';
import { ProductionChip } from '@/environments/ProductionBadge.tsx';
import { useCurrentEnvironment, useSelectEnvironment } from '@/environments/use-environment.ts';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu.tsx';

const NONE = '__none__';

export function EnvironmentSwitcher() {
  const environments = useEnvironments();
  const current = useCurrentEnvironment();
  const select = useSelectEnvironment();
  const list = environments.data?.environments ?? [];
  const name = current?.name ?? 'No environment';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Environment: ${name}`}
        className="flex h-9 max-w-56 items-center gap-1.5 rounded-md border px-2.5 text-sm hover:bg-surface-hover"
      >
        <Server className="size-3.5 shrink-0 text-muted-text" aria-hidden="true" />
        <span className="truncate">{name}</span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-text" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Environment</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={current?.id ?? NONE}
          onValueChange={(value) => select.mutate(value === NONE ? null : value)}
        >
          <DropdownMenuRadioItem value={NONE}>No environment</DropdownMenuRadioItem>
          {list.map((e) => (
            <DropdownMenuRadioItem key={e.id} value={e.id}>
              <span className="truncate">{e.name}</span>
              {e.protected ? <ProductionChip /> : null}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {environments.isSuccess && list.length === 0 ? (
          <p className="px-2 py-1.5 text-xs text-muted-text">No environments yet</p>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/settings/environments">
            <Settings2 className="size-4" aria-hidden="true" />
            Manage environments
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
