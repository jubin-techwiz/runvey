import { useRouter } from '@tanstack/react-router';
import { ChevronsUpDown, Plus } from 'lucide-react';
import { useState } from 'react';
import { useCurrentWorkspace, useSignedInUser, useWorkspaces } from '@/api/queries.ts';
import { rememberWorkspace } from '@/auth/workspace-choice.ts';
import { isInstanceAdmin } from '@/settings/permissions.ts';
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
import { CreateWorkspaceDialog } from '@/workspaces/CreateWorkspaceDialog.tsx';

export function WorkspaceSwitcher() {
  const { data } = useWorkspaces();
  const current = useCurrentWorkspace();
  const user = useSignedInUser();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const workspaces = (data?.workspaces ?? []).filter((w) => w.status === 'active');
  const name = current?.name ?? 'Workspace';

  // Workspace data is cached per workspace, so switching shows the new one's data at once;
  // the router reloads so page loaders run for it too.
  const switchTo = (id: string) => {
    if (id === current?.id) return;
    rememberWorkspace(id);
    void router.invalidate();
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Workspace: ${name}`}
          className="flex h-9 max-w-56 items-center gap-1.5 rounded-md px-2 text-sm font-medium hover:bg-surface-hover"
        >
          <span className="truncate">{name}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-text" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={current?.id ?? ''} onValueChange={switchTo}>
            {workspaces.map((w) => (
              <DropdownMenuRadioItem key={w.id} value={w.id}>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{w.name}</span>
                  <span className="text-xs text-muted-text">
                    {w.kind === 'personal'
                      ? 'Personal'
                      : `${w.memberCount} ${w.memberCount === 1 ? 'member' : 'members'}`}
                  </span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {isInstanceAdmin(user) ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden="true" />
                Create workspace
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
