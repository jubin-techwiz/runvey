import { Outlet, useRouterState } from '@tanstack/react-router';
import { isPublicPath } from '@/auth/require-session.ts';
import { SessionWatcher } from '@/auth/session.tsx';
import { AppShell } from './AppShell.tsx';

export function RootLayout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // Setup, sign-in and invitations stand alone, without the app's navigation.
  if (isPublicPath(pathname)) {
    return (
      <main id="main" className="grid min-h-dvh place-items-center bg-background p-6">
        <SessionWatcher />
        <Outlet />
      </main>
    );
  }
  return (
    <AppShell>
      <SessionWatcher />
      <Outlet />
    </AppShell>
  );
}
