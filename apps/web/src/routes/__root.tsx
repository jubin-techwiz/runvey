import { createRootRouteWithContext } from '@tanstack/react-router';
import { RootLayout } from '@/app-shell/RootLayout.tsx';
import { isPublicPath, requireSession } from '@/auth/require-session.ts';
import { NotFound } from '@/components/NotFound.tsx';
import { PageSkeleton } from '@/components/PageSkeleton.tsx';
import type { RouterContext } from '@/router-context.ts';
import { RouteError } from '@/router-defaults.tsx';

export const Route = createRootRouteWithContext<RouterContext>()({
  // Every page but setup, login and accept-invite needs a session.
  beforeLoad: async ({ context, location }) =>
    isPublicPath(location.pathname) ? { user: null } : requireSession({ context, location }),
  component: RootLayout,
  errorComponent: RouteError,
  notFoundComponent: NotFound,
  pendingComponent: PageSkeleton,
});
