import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AppRoot } from '@/AppRoot.tsx';
import { RootLayout } from '@/app-shell/RootLayout.tsx';
import { ComingSoonAction } from '@/components/ComingSoonAction.tsx';
import { createQueryClient } from '@/query-client.ts';
import type { RouterContext } from '@/router-context.ts';
import { routerDefaults } from '@/router-defaults.tsx';
import { renderApp } from '@/test/render.tsx';
import { TooltipProvider } from '@/ui/tooltip.tsx';

const PAGES = [
  {
    path: '/',
    title: 'Home',
    empty: 'Welcome to Runvey',
    body: 'Import an API, create your first test and run it. Your failures and recent work will appear here.',
  },
  {
    path: '/runs',
    title: 'Runs',
    empty: 'No runs yet',
    body: 'Run a test to see its result here.',
  },
  {
    path: '/tests',
    title: 'Tests',
    empty: 'No tests yet',
    body: 'Create one from an API you imported.',
  },
  {
    path: '/apis',
    title: 'APIs',
    empty: 'No APIs yet',
    body: 'Import an OpenAPI or Postman definition to start testing its endpoints.',
  },
  {
    path: '/automation',
    title: 'Automation',
    empty: 'Run a suite every morning',
    body: 'A schedule runs a test, workflow or suite on a timetable, on the environment you choose, and tells your team when it starts failing.',
  },
  {
    path: '/help',
    title: 'Help',
    empty: 'Help articles are on their way',
    body: 'Press ? any time to see keyboard shortcuts.',
  },
] as const;

const main = () => screen.getByRole('main');

describe('routes', () => {
  it.each(PAGES)(
    'each route renders its title and empty state: $path',
    async ({ path, title, empty, body }) => {
      await renderApp(path);
      expect(within(main()).getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
      expect(within(main()).getByRole('heading', { name: empty })).toBeInTheDocument();
      expect(within(main()).getByText(body)).toBeInTheDocument();
    },
  );

  it('document title follows page', async () => {
    await renderApp('/runs');
    expect(document.title).toBe('Runs · Runvey');
  });

  it('known tool page', async () => {
    await renderApp('/tools/cron-studio');
    expect(
      within(main()).getByRole('heading', { level: 1, name: 'Cron Studio' }),
    ).toBeInTheDocument();
    expect(
      within(main()).getByRole('heading', { name: 'Cron Studio is coming soon' }),
    ).toBeInTheDocument();
  });

  it('unknown tool shows not found', async () => {
    await renderApp('/tools/nope');
    expect(within(main()).getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getAllByRole('navigation', { name: 'Main' }).length).toBeGreaterThan(0);
  });

  it('home links to the import dialog', async () => {
    const { router } = await renderApp('/');
    await userEvent.click(within(main()).getByRole('link', { name: 'Import API' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/apis/import'));
    expect(await screen.findByRole('dialog', { name: 'Import API' })).toBeInTheDocument();
  });

  it('unknown path shows not found', async () => {
    await renderApp('/nothing');
    expect(within(main()).getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(within(main()).getByRole('link', { name: 'Go to Home' })).toHaveAttribute('href', '/');
  });

  it('disabled actions explain themselves', async () => {
    render(
      <TooltipProvider delayDuration={300}>
        <ComingSoonAction label="Generate tests" />
      </TooltipProvider>,
    );
    const button = screen.getByRole('button', { name: 'Generate tests' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await userEvent.tab();
    while (document.activeElement !== button) await userEvent.tab();
    expect((await screen.findByRole('tooltip')).textContent).toBe(
      'Available in an upcoming release',
    );
  });
});

describe('route states', () => {
  function testRouter(path: string) {
    const root = createRootRouteWithContext<RouterContext>()({ component: RootLayout });
    const broken = createRoute({
      getParentRoute: () => root,
      path: '/broken',
      loader: () => {
        throw new Error('boom');
      },
      component: () => <h1>never</h1>,
    });
    const slow = createRoute({
      getParentRoute: () => root,
      path: '/slow',
      pendingMs: 0,
      loader: () => new Promise<never>(() => {}),
      component: () => <h1>never</h1>,
    });
    const queryClient = createQueryClient();
    const router = createRouter({
      ...routerDefaults,
      routeTree: root.addChildren([broken, slow]),
      history: createMemoryHistory({ initialEntries: [path] }),
      context: { queryClient },
    });
    return { router, queryClient };
  }

  it('route error shows error state', async () => {
    const { router, queryClient } = testRouter('/broken');
    render(<AppRoot router={router} queryClient={queryClient} />);
    expect(
      await within(await screen.findByRole('main')).findByRole('heading', {
        name: 'Something went wrong',
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('navigation', { name: 'Main' }).length).toBeGreaterThan(0);
  });

  it('pending shows skeleton', async () => {
    const { router, queryClient } = testRouter('/slow');
    render(<AppRoot router={router} queryClient={queryClient} />);
    const main = await screen.findByRole('main');
    expect(await within(main).findByRole('status', { name: 'Loading' })).toBeInTheDocument();
  });
});
