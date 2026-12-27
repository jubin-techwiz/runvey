import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { AppProviders } from '@/app-shell/AppProviders.tsx';
import { AppShell } from '@/app-shell/AppShell.tsx';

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
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...result, router };
}
