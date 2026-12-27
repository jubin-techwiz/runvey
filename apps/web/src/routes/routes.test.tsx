import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AppRoot } from '@/AppRoot.tsx';
import { RootLayout } from '@/app-shell/RootLayout.tsx';
import { createQueryClient } from '@/query-client.ts';
import type { RouterContext } from '@/router-context.ts';
import { routerDefaults } from '@/router-defaults.tsx';
import { renderApp } from '@/test/render.tsx';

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
    body: 'Runs appear here when you run a test, a schedule fires or CI calls Runvey.',
  },
  {
    path: '/tests',
    title: 'Tests',
    empty: 'No tests yet',
    body: 'Create a test from an API, record one in the browser, or describe it to AI.',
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
    empty: 'Nothing automated yet',
    body: 'Schedule runs, connect CI and send alerts when something fails.',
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

  it('each route renders its title and empty state: /settings', async () => {
    await renderApp('/settings');
    expect(within(main()).getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    const about = within(main()).getByRole('region', { name: 'About' });
    expect(
      within(about).getByText('Runvey 0.1.0. From Foundry App Studio. Licensed under AGPL-3.0.'),
    ).toBeInTheDocument();
  });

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

  it('unknown path shows not found', async () => {
    await renderApp('/nothing');
    expect(within(main()).getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(within(main()).getByRole('link', { name: 'Go to Home' })).toHaveAttribute('href', '/');
  });

  it('disabled actions explain themselves', async () => {
    await renderApp('/apis');
    const button = within(main()).getByRole('button', { name: 'Import API' });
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
