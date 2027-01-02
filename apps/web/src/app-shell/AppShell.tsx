import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { CommandPalette, SearchButton } from '@/command/CommandPalette.tsx';
import { HelpSheet } from '@/help/HelpSheet.tsx';
import { useHotkey } from '@/lib/hotkeys.ts';
import { ToolDialog } from '@/tools/ToolDialog.tsx';
import { AiPanel } from './AiPanel.tsx';
import { ALL_NAV, type NavItem } from './nav-items.ts';
import { useRememberAppLocation } from './SettingsNav.tsx';
import { ShortcutsDialog } from './ShortcutsDialog.tsx';
import { Sidebar } from './Sidebar.tsx';
import { SkipLink } from './SkipLink.tsx';
import { TopBar } from './TopBar.tsx';

function NavShortcut({ item }: { item: NavItem }) {
  const navigate = useNavigate();
  const letter = item.shortcut.split(' ')[1]?.toLowerCase() ?? '';
  useHotkey(`g ${letter}`, () => {
    void navigate({ to: item.to });
  });
  return null;
}

export function AppShell({ children }: { children: ReactNode }) {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  useRememberAppLocation();
  return (
    <div className="flex h-full min-h-0 bg-background text-text">
      <SkipLink />
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar search={<SearchButton />} />
        <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-auto focus:outline-none">
          {children}
        </main>
      </div>
      {ALL_NAV.map((item) => (
        <NavShortcut key={item.id} item={item} />
      ))}
      <AiPanel />
      <HelpSheet onShowShortcuts={() => setShortcutsOpen(true)} />
      <CommandPalette />
      <ToolDialog />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </div>
  );
}
