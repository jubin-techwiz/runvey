import { Menu } from 'lucide-react';
import { useState } from 'react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui/sheet.tsx';
import { NavList } from './NavList.tsx';

export function MobileNav() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-9 items-center gap-2 rounded-md px-2 text-sm font-medium hover:bg-surface-hover md:hidden"
      >
        <Menu className="size-4" aria-hidden="true" />
        Menu
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="w-64 bg-surface p-3">
          <SheetHeader className="p-0 pb-2">
            <SheetTitle>Runvey</SheetTitle>
            <SheetDescription className="sr-only">Go to a section of Runvey.</SheetDescription>
          </SheetHeader>
          <NavList onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
    </>
  );
}
