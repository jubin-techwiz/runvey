import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils.ts';
import { LogoMark, Wordmark } from './Logo.tsx';
import { NavList } from './NavList.tsx';
import { SettingsNav, useInSettings } from './SettingsNav.tsx';

const STORAGE_KEY = 'runvey.sidebar';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(STORAGE_KEY, next ? 'collapsed' : 'expanded');
    } catch {
      // Storage blocked: the choice lasts for this visit only.
    }
  };
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;
  const inSettings = useInSettings();
  if (inSettings) {
    return (
      <aside className="hidden w-56 shrink-0 flex-col gap-3 border-r bg-surface p-2 md:flex">
        <div className="flex h-9 items-center px-1.5">
          <Wordmark />
        </div>
        <SettingsNav />
      </aside>
    );
  }
  return (
    <aside
      className={cn(
        'hidden shrink-0 flex-col gap-3 border-r bg-surface p-2 md:flex',
        collapsed ? 'w-14' : 'w-56',
      )}
    >
      <div className="flex h-9 items-center justify-between px-1.5">
        {collapsed ? <LogoMark /> : <Wordmark />}
      </div>
      <NavList collapsed={collapsed} />
      <button
        type="button"
        onClick={toggle}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        className="flex h-8 items-center justify-center rounded-md text-muted-text hover:bg-surface-hover hover:text-text"
      >
        <ToggleIcon className="size-4" aria-hidden="true" />
      </button>
    </aside>
  );
}
