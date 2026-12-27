import { createRootRouteWithContext } from '@tanstack/react-router';
import { RootLayout } from '@/app-shell/RootLayout.tsx';
import { NotFound } from '@/components/NotFound.tsx';
import { PageSkeleton } from '@/components/PageSkeleton.tsx';
import type { RouterContext } from '@/router-context.ts';
import { RouteError } from '@/router-defaults.tsx';

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  errorComponent: RouteError,
  notFoundComponent: NotFound,
  pendingComponent: PageSkeleton,
});
