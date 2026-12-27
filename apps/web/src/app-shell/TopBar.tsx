import { Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { useAiPanel } from './ai-panel-state.tsx';
import { EnvironmentSwitcher } from './EnvironmentSwitcher.tsx';
import { MobileNav } from './MobileNav.tsx';
import { HelpMenu, UserMenu } from './UserMenu.tsx';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.tsx';

export function TopBar({
  search,
  onShowShortcuts,
}: {
  search?: ReactNode;
  onShowShortcuts: () => void;
}) {
  const { toggle } = useAiPanel();
  return (
    <header className="flex h-14 shrink-0 flex-wrap items-center gap-2 border-b bg-background px-3">
      <MobileNav />
      <WorkspaceSwitcher />
      <EnvironmentSwitcher />
      {/* Production badge slot: shown when the selected environment is marked production (M1). */}
      <div className="flex-1" />
      {search}
      <button
        type="button"
        onClick={toggle}
        aria-label="AI assistant"
        className="flex size-9 items-center justify-center rounded-md hover:bg-surface-hover"
      >
        <Sparkles className="size-4 text-primary" aria-hidden="true" />
      </button>
      <HelpMenu onShowShortcuts={onShowShortcuts} />
      <UserMenu />
    </header>
  );
}
