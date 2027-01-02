import type { LucideIcon } from 'lucide-react';
import { CircleHelp, Monitor, Moon, Sparkles, Sun, Wrench } from 'lucide-react';
import { ALL_NAV } from '@/app-shell/nav-items.ts';
import type { ThemePreference } from '@/theme/theme.ts';
import { TOOLS } from '@/tools/registry.ts';

export type CommandItem =
  | { kind: 'navigate'; id: string; label: string; icon: LucideIcon; to: string; shortcut?: string }
  | { kind: 'tool'; id: string; label: string; icon: LucideIcon; toolId: string }
  | { kind: 'ai'; id: string; label: string; icon: LucideIcon }
  | { kind: 'help'; id: string; label: string; icon: LucideIcon }
  | { kind: 'theme'; id: string; label: string; icon: LucideIcon; theme: ThemePreference };

export type CommandGroup = { heading: 'Go to' | 'Tools' | 'Actions'; items: CommandItem[] };

// Help articles are a fourth group, searched on the server as the person types.
export const HELP_GROUP = 'Help articles';

export const COMMAND_GROUPS: readonly CommandGroup[] = [
  {
    heading: 'Go to',
    items: ALL_NAV.map((n) => ({
      kind: 'navigate',
      id: `go-${n.id}`,
      label: n.label,
      icon: n.icon,
      to: n.to,
      shortcut: n.shortcut,
    })),
  },
  {
    heading: 'Tools',
    items: TOOLS.map((t) => ({
      kind: 'tool',
      id: `tool-${t.id}`,
      label: t.name,
      icon: Wrench,
      toolId: t.id,
    })),
  },
  {
    heading: 'Actions',
    items: [
      { kind: 'ai', id: 'toggle-ai', label: 'Toggle AI assistant', icon: Sparkles },
      { kind: 'help', id: 'open-help', label: 'Open help', icon: CircleHelp },
      { kind: 'theme', id: 'theme-light', label: 'Theme: light', icon: Sun, theme: 'light' },
      { kind: 'theme', id: 'theme-dark', label: 'Theme: dark', icon: Moon, theme: 'dark' },
      { kind: 'theme', id: 'theme-system', label: 'Theme: system', icon: Monitor, theme: 'system' },
    ],
  },
];
