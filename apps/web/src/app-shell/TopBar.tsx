import { CircleHelp, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { ProductionBadge } from '@/environments/ProductionBadge.tsx';
import { useCurrentEnvironment } from '@/environments/use-environment.ts';
import { useUnseenWhatsNew } from '@/help/HelpSheet.tsx';
import { useHelp } from '@/help/help-state.tsx';
import { useAiPanel } from './ai-panel-state.tsx';
import { EnvironmentSwitcher } from './EnvironmentSwitcher.tsx';
import { HELP_BUTTON_ID } from './help-button-id.ts';
import { MobileNav } from './MobileNav.tsx';
import { UserMenu } from './UserMenu.tsx';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.tsx';

function HelpButton() {
  const help = useHelp();
  const unseen = useUnseenWhatsNew();
  return (
    <button
      type="button"
      id={HELP_BUTTON_ID}
      onClick={() => help.setOpen(!help.open)}
      aria-label="Help"
      aria-expanded={help.open}
      {...(unseen ? { 'aria-describedby': 'whats-new-note' } : {})}
      className="relative flex size-9 items-center justify-center rounded-md hover:bg-surface-hover"
    >
      <CircleHelp className="size-4" aria-hidden="true" />
      {unseen ? (
        <>
          <span
            data-testid="whats-new-dot"
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary"
          />
          <span id="whats-new-note" className="sr-only">
            {`What's new has news for ${unseen}.`}
          </span>
        </>
      ) : null}
    </button>
  );
}

export function TopBar({ search }: { search?: ReactNode }) {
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
      <HelpButton />
      <UserMenu />
    </header>
  );
}
