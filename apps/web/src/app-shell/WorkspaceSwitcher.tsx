import { ChevronsUpDown } from 'lucide-react';

export function WorkspaceSwitcher() {
  return (
    <button
      type="button"
      aria-label="Workspace: Personal"
      className="flex h-9 items-center gap-1.5 rounded-md px-2 text-sm font-medium hover:bg-surface-hover"
    >
      Personal
      <ChevronsUpDown className="size-3.5 text-muted-text" aria-hidden="true" />
    </button>
  );
}
