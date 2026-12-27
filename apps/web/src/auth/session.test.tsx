import { EnvironmentList } from '@runvey/contracts';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client.ts';
import { installFakeApi } from '@/test/fake-api.ts';
import { renderApp } from '@/test/render.tsx';

describe('session', () => {
  it('signed-out user is sent to login with next', async () => {
    installFakeApi({ 'GET /api/auth/state': () => ({ body: { state: 'login' } }) });
    const { router } = await renderApp('/apis?tag=pets');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toEqual({ next: '/apis?tag=pets' });
  });

  it('fresh instance is sent to setup', async () => {
    installFakeApi({ 'GET /api/auth/state': () => ({ body: { state: 'setup' } }) });
    const { router } = await renderApp('/runs');
    await waitFor(() => expect(router.state.location.pathname).toBe('/setup'));
  });

  it('a signed-in user sees the page', async () => {
    installFakeApi();
    await renderApp('/apis');
    expect(await screen.findByRole('heading', { level: 1, name: 'APIs' })).toBeInTheDocument();
  });

  it('a 401 from any query ends the session and goes to login', async () => {
    let signedIn = true;
    installFakeApi({
      'GET /api/auth/state': () => ({
        body: signedIn
          ? {
              state: 'signed-in',
              user: {
                id: 'u1',
                username: 'olive',
                displayName: 'Olive',
                email: null,
                instanceRole: 'owner',
              },
            }
          : { state: 'login' },
      }),
      'GET /api/workspaces': () => {
        signedIn = false;
        return {
          status: 401,
          body: { error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' } },
        };
      },
    });
    const { router } = await renderApp('/tests');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toEqual({ next: '/tests' });
  });

  it('a signed-in user who opens login goes to next', async () => {
    installFakeApi();
    const { router } = await renderApp('/login?next=%2Fruns');
    await waitFor(() => expect(router.state.location.pathname).toBe('/runs'));
  });

  it('a 401 after the page loaded ends the session the same way', async () => {
    installFakeApi({
      'GET /api/environments': () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' } },
      }),
    });
    const { router } = await renderApp('/runs?page=2');
    await screen.findByRole('heading', { level: 1, name: 'Runs' });
    await expect(api('GET', '/environments', { schema: EnvironmentList })).rejects.toMatchObject({
      status: 401,
    });
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toEqual({ next: '/runs?page=2' });
  });

  it('next never leaves the site', async () => {
    installFakeApi();
    const { router } = await renderApp('/login?next=%2F%2Fevil.example%2Fx');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});
