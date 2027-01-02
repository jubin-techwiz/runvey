import { Link, useRouter, useRouterState } from '@tanstack/react-router';
import { ChevronLeft } from 'lucide-react';
import { useEffect } from 'react';
import { cn } from '@/lib/utils.ts';

const GROUPS = [
  { label: 'Your account', items: [{ to: '/settings/profile', label: 'Profile' }] },
  {
    label: 'This workspace',
    items: [
      { to: '/settings/workspace', label: 'General' },
      { to: '/settings/members', label: 'Members' },
      { to: '/settings/environments', label: 'Environments' },
      { to: '/settings/ai', label: 'AI' },
    ],
  },
  { label: 'Runvey', items: [{ to: '/settings/about', label: 'About' }] },
] as const;

export const isSettingsPath = (pathname: string) =>
  pathname === '/settings' || pathname.startsWith('/settings/');

export const useInSettings = () =>
  useRouterState({ select: (s) => isSettingsPath(s.location.pathname) });

// "Back to app" returns to the last page outside Settings.
let lastAppHref = '/';
export function useRememberAppLocation(): void {
  const href = useRouterState({ select: (s) => s.location.href });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => {
    if (!isSettingsPath(pathname)) lastAppHref = href;
  }, [href, pathname]);
}

const linkClass = cn(
  'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-text',
  'hover:bg-surface-hover hover:text-text',
  'data-[status=active]:bg-surface-hover data-[status=active]:font-semibold data-[status=active]:text-text',
);

// In Settings the sidebar shows the Settings sections instead of the main navigation.
export function SettingsNav({ onNavigate }: { onNavigate?: () => void }) {
  const router = useRouter();
  return (
    <nav aria-label="Settings" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
      <a
        href={lastAppHref}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          onNavigate?.();
          void router.navigate({ href: lastAppHref });
        }}
        className={cn(linkClass, 'text-text')}
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Back to app
      </a>
      <p className="mx-2.5 mt-3 text-base font-semibold text-text">Settings</p>
      {GROUPS.map((group) => (
        <div key={group.label} className="mt-4 flex flex-col gap-0.5">
          <p className="mx-2.5 mb-1 text-xs font-medium text-muted-text">{group.label}</p>
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => (
              <li key={item.to}>
                <Link to={item.to} onClick={onNavigate} className={linkClass}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
