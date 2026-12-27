import type { Workspace } from '@runvey/contracts';
import { setCurrentWorkspace } from '@/api/client.ts';

const WORKSPACE_KEY = 'runvey.workspace';

// The workspace to work in: the last one chosen, while it is still active and yours; else your
// personal workspace.
export function chooseWorkspace(workspaces: readonly Workspace[]): string | null {
  const stored = localStorage.getItem(WORKSPACE_KEY);
  const usable = workspaces.find((w) => w.id === stored && w.status === 'active');
  return (usable ?? workspaces.find((w) => w.kind === 'personal') ?? workspaces[0])?.id ?? null;
}

export function rememberWorkspace(id: string): void {
  localStorage.setItem(WORKSPACE_KEY, id);
  setCurrentWorkspace(id);
}
