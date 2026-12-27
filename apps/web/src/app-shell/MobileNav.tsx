import { Menu } from 'lucide-react';
import { useState } from 'react';
import { useRestoreFocus } from '@/lib/restore-focus.ts';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui/sheet.tsx';
import { EnvironmentSwitcher } from './EnvironmentSwitcher.tsx';
import { NavList } from './NavList.tsx';
import { SettingsNav, useInSettings } from './SettingsNav.tsx';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.tsx';

// Below md the sidebar is hidden: the drawer carries the navigation and the workspace
// and environment controls, so the top bar fits on one row at phone width.
export function MobileNav() {
  const [open, setOpen] = useState(false);
  const restoreFocus = useRestoreFocus(open);
  const inSettings = useInSettings();
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="flex h-9 items-center gap-2 rounded-md px-2 text-sm font-medium hover:bg-surface-hover md:hidden"
      >
        <Menu className="size-4" aria-hidden="true" />
        Menu
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="w-64 bg-surface p-3" onCloseAutoFocus={restoreFocus}>
          <SheetHeader className="p-0 pb-2">
            <SheetTitle>Runvey</SheetTitle>
            <SheetDescription className="sr-only">Go to a section of Runvey.</SheetDescription>
          </SheetHeader>
          <div className="flex flex-col items-start gap-2 border-b pb-3">
            <WorkspaceSwitcher />
            <EnvironmentSwitcher />
          </div>
          {inSettings ? (
            <SettingsNav onNavigate={() => setOpen(false)} />
          ) : (
            <NavList onNavigate={() => setOpen(false)} />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
