import { type ErrorComponentProps, useRouter } from '@tanstack/react-router';
import { ErrorState } from '@/components/ErrorState.tsx';
import { NotFound } from '@/components/NotFound.tsx';
import { PageSkeleton } from '@/components/PageSkeleton.tsx';

export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  if (import.meta.env.DEV) console.error(error);
  return (
    <ErrorState
      body="This page hit an unexpected problem. Try again, or reload Runvey if it keeps happening."
      onRetry={() => {
        reset();
        void router.invalidate();
      }}
    />
  );
}

// Shared by the app router and test routers, so every route gets the same
// loading, error and not-found states inside the shell.
export const routerDefaults = {
  defaultPendingComponent: PageSkeleton,
  defaultErrorComponent: RouteError,
  defaultNotFoundComponent: NotFound,
  defaultPreload: 'intent',
  scrollRestoration: true,
} as const;
