import { useQueryClient } from '@tanstack/react-query';
import { Link, useRouter } from '@tanstack/react-router';
import { CircleHelp, Keyboard, LogOut, Monitor, Moon, Sun } from 'lucide-react';
import { useSession } from '@/api/queries.ts';
import { signOut } from '@/auth/session.tsx';
import { useTheme } from '@/theme/ThemeProvider.tsx';
import type { ThemePreference } from '@/theme/theme.ts';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu.tsx';

const THEMES: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

export function HelpMenu({ onShowShortcuts }: { onShowShortcuts: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Help"
        className="flex size-9 items-center justify-center rounded-md hover:bg-surface-hover"
      >
        <CircleHelp className="size-4" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <Link to="/help">Help articles</Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onShowShortcuts}>
          <Keyboard className="size-4" aria-hidden="true" />
          Keyboard shortcuts
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Two letters for the avatar: the first letters of the first two words of the name.
function initials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0] ?? '')
    .join('');
  return letters.toUpperCase() || '?';
}

export function UserMenu() {
  const { preference, setPreference } = useTheme();
  const session = useSession();
  const queryClient = useQueryClient();
  const router = useRouter();
  const user = session.data?.state === 'signed-in' ? session.data.user : null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Account and theme"
        className="flex size-9 items-center justify-center rounded-full bg-surface-hover text-xs font-semibold"
      >
        <span aria-hidden="true">{user ? initials(user.displayName) : 'Me'}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {user ? (
          <>
            <DropdownMenuLabel className="grid gap-0.5">
              <span className="truncate text-sm font-medium text-text">{user.displayName}</span>
              <span className="truncate text-xs font-normal text-muted-text">
                {user.email ?? user.username}
              </span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={preference}
          onValueChange={(v) => {
            if (v === 'light' || v === 'dark' || v === 'system') setPreference(v);
          }}
        >
          {THEMES.map(({ value, label, icon: Icon }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              <Icon className="size-4" aria-hidden="true" />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/settings">Settings</Link>
        </DropdownMenuItem>
        {user ? (
          <DropdownMenuItem onSelect={() => void signOut(queryClient, router)}>
            <LogOut className="size-4" aria-hidden="true" />
            Sign out
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
