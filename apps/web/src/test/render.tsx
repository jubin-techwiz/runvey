import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { AppRoot } from '@/AppRoot.tsx';
import { AppProviders } from '@/app-shell/AppProviders.tsx';
import { AppShell } from '@/app-shell/AppShell.tsx';
import { createQueryClient } from '@/query-client.ts';
import { createAppRouter } from '@/router.ts';

const PATHS = ['/', '/runs', '/tests', '/apis', '/automation', '/settings', '/help'];

// Renders the shell around stub pages, at the given path, with an in-memory router.
export async function renderShell(path = '/') {
  const rootRoute = createRootRoute({
    component: () => (
      <AppShell>
        <Outlet />
      </AppShell>
    ),
  });
  const children = PATHS.map((p) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path: p,
      component: () => <h1>{`page ${p}`}</h1>,
    }),
  );
  const router = createRouter({
    routeTree: rootRoute.addChildren(children),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  const result = render(
    <QueryClientProvider client={createQueryClient()}>
      <AppProviders>
        <RouterProvider router={router} />
      </AppProviders>
    </QueryClientProvider>,
  );
  return { ...result, router };
}

// Renders the real app (generated route tree, providers, shell) at the given path.
export async function renderApp(path = '/') {
  const queryClient = createQueryClient();
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  const result = render(<AppRoot router={router} queryClient={queryClient} />);
  return { ...result, router };
}
