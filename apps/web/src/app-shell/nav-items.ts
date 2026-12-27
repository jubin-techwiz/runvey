import { Braces, House, ListChecks, type LucideIcon, Play, Settings, Timer } from 'lucide-react';

export type NavItem = {
  id: 'home' | 'runs' | 'tests' | 'apis' | 'automation' | 'settings';
  label: string;
  to: string;
  icon: LucideIcon;
  shortcut: string;
};

export const PRIMARY_NAV: readonly NavItem[] = [
  { id: 'home', label: 'Home', to: '/', icon: House, shortcut: 'G H' },
  { id: 'runs', label: 'Runs', to: '/runs', icon: Play, shortcut: 'G R' },
  { id: 'tests', label: 'Tests', to: '/tests', icon: ListChecks, shortcut: 'G T' },
  { id: 'apis', label: 'APIs', to: '/apis', icon: Braces, shortcut: 'G A' },
  { id: 'automation', label: 'Automation', to: '/automation', icon: Timer, shortcut: 'G U' },
];

export const SETTINGS_NAV: NavItem = {
  id: 'settings',
  label: 'Settings',
  to: '/settings',
  icon: Settings,
  shortcut: 'G S',
};

export const ALL_NAV: readonly NavItem[] = [...PRIMARY_NAV, SETTINGS_NAV];
