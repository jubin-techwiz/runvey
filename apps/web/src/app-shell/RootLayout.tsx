import { Outlet } from '@tanstack/react-router';
import { AppShell } from './AppShell.tsx';

export function RootLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
