import { Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { ProductionBadge } from '@/environments/ProductionBadge.tsx';
import { useCurrentEnvironment } from '@/environments/use-environment.ts';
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
  const environment = useCurrentEnvironment();
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-background px-3">
      <MobileNav />
      {/* At phone width these live in the menu drawer instead (MobileNav). */}
      <div className="hidden items-center gap-2 md:flex">
        <WorkspaceSwitcher />
        <EnvironmentSwitcher />
      </div>
      {/* Shown at every width while a protected environment is selected. */}
      {environment?.protected ? <ProductionBadge /> : null}
      <div className="min-w-0 flex-1" />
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
