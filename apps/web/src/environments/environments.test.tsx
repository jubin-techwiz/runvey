import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi } from '@/test/fake-api.ts';
import { LIVE, STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const topBar = () => screen.getAllByRole('banner')[0] as HTMLElement;
const main = () => screen.getByRole('main');

function envServer(selected: string | null = null, extra: Record<string, FakeHandler> = {}) {
  let environmentId = selected;
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING, LIVE] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId } }),
    'PUT /api/preferences/environment': ({ body }) => {
      environmentId = (body as { environmentId: string | null }).environmentId;
      return { body: { environmentId } };
    },
    ...extra,
  });
}

describe('environment switcher', () => {
  it('lists environments and No environment', async () => {
    envServer();
    await renderApp('/');
    await userEvent
      .setup()
      .click(await within(topBar()).findByRole('button', { name: 'Environment: No environment' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitemradio', { name: 'No environment' })).toBeChecked();
    expect(within(menu).getByRole('menuitemradio', { name: /Staging/ })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitemradio', { name: /Live/ })).toBeInTheDocument();
  });

  it('selecting one persists it', async () => {
    const api = envServer();
    await renderApp('/');
    const u = userEvent.setup();
    await u.click(await within(topBar()).findByRole('button', { name: /^Environment:/ }));
    await u.click(await screen.findByRole('menuitemradio', { name: /Staging/ }));
    expect(
      await within(topBar()).findByRole('button', { name: 'Environment: Staging' }),
    ).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === 'PUT')?.body).toEqual({ environmentId: 'e1' });
  });

  it('Manage environments links to Settings', async () => {
    envServer();
    const { router } = await renderApp('/');
    const u = userEvent.setup();
    await u.click(await within(topBar()).findByRole('button', { name: /^Environment:/ }));
    await u.click(await screen.findByRole('menuitem', { name: 'Manage environments' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/environments'));
  });

  it('a protected environment shows the Production badge', async () => {
    envServer('e2');
    await renderApp('/');
    const badge = await within(topBar()).findByText('Production');
    // Text and an icon, not colour alone.
    expect(badge.closest('[data-slot="production-badge"]')?.querySelector('svg')).not.toBeNull();
  });

  it('no badge for an ordinary environment', async () => {
    envServer('e1');
    await renderApp('/');
    await within(topBar()).findByRole('button', { name: 'Environment: Staging' });
    expect(within(topBar()).queryByText('Production')).not.toBeInTheDocument();
  });
});

describe('environment settings', () => {
  it('shows the empty state', async () => {
    await renderApp('/settings/environments');
    expect(
      await within(main()).findByRole('heading', { name: 'No environments yet' }),
    ).toBeInTheDocument();
    expect(
      within(main()).getByText(
        'Add an environment for each place you test, like Staging or Production.',
      ),
    ).toBeInTheDocument();
    expect(
      within(main()).getAllByRole('button', { name: 'Add environment' }).length,
    ).toBeGreaterThan(0);
  });

  it('adds an environment with a variable', async () => {
    const api = installFakeApi({
      'POST /api/environments': ({ body }) => ({
        status: 201,
        body: { ...STAGING, ...(body as object), id: 'e9' },
      }),
    });
    await renderApp('/settings/environments');
    const u = userEvent.setup();
    await u.click(
      (await within(main()).findAllByRole('button', { name: 'Add environment' }))[0] as HTMLElement,
    );
    const form = await screen.findByRole('form', { name: 'New environment' });
    await u.type(within(form).getByLabelText('Name'), 'Staging');
    await u.type(within(form).getByLabelText('Base URL'), 'https://staging.example.com');
    await u.click(within(form).getByRole('button', { name: 'Add variable' }));
    await u.type(within(form).getByLabelText('Variable 1 name'), 'region');
    await u.type(within(form).getByLabelText('Variable 1 value'), 'eu-west');
    await u.click(within(form).getByRole('button', { name: 'Create environment' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'POST')).toBe(true));
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({
      name: 'Staging',
      baseUrl: 'https://staging.example.com',
      protected: false,
      variables: [{ name: 'region', value: 'eu-west', secret: false }],
      defaultHeaders: {},
      requestTimeoutMs: null,
      trustedHosts: [],
      allowInsecureTls: false,
      apis: [],
      webApps: [],
    });
  });

  it('a secret shows masked and keeps its value on save', async () => {
    const api = envServer(null, {
      'PATCH /api/environments/e1': ({ body }) => ({ body: { ...STAGING, ...(body as object) } }),
    });
    await renderApp('/settings/environments');
    const form = await screen.findByRole('form', { name: 'Edit Staging' });
    expect(within(form).getByText('Hidden')).toBeInTheDocument();
    expect(within(form).queryByDisplayValue('***')).not.toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Replace apiToken' })).toBeInTheDocument();
    const u = userEvent.setup();
    const base = within(form).getByLabelText('Base URL');
    await u.clear(base);
    await u.type(base, 'https://staging2.example.com');
    await u.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true));
    const sent = api.calls.find((c) => c.method === 'PATCH')?.body as {
      baseUrl: string;
      variables: unknown[];
      defaultHeaders: unknown;
    };
    expect(sent.baseUrl).toBe('https://staging2.example.com');
    expect(sent.variables).toEqual([
      { name: 'region', value: 'eu-west', secret: false },
      { name: 'apiToken', value: '***', secret: true },
    ]);
    expect(sent.defaultHeaders).toEqual({ Accept: 'application/json' });
  });

  it("saving keeps the environment's API settings and web apps", async () => {
    const withServices = {
      ...STAGING,
      apis: [
        {
          sourceId: 's1',
          sourceName: 'Pets API',
          baseUrl: 'https://pets.staging.example.com',
          defaultHeaders: { 'X-Key': '***' },
          variables: [{ name: 'petId', value: '7', secret: false }],
        },
      ],
      webApps: [{ name: 'shop', url: 'https://shop.staging.example.com' }],
    };
    const api = envServer(null, {
      'GET /api/environments': () => ({ body: { environments: [withServices, LIVE] } }),
      'PATCH /api/environments/e1': ({ body }) => ({
        body: { ...withServices, ...(body as object) },
      }),
    });
    await renderApp('/settings/environments');
    const form = await screen.findByRole('form', { name: 'Edit Staging' });
    const u = userEvent.setup();
    const base = within(form).getByLabelText('Base URL');
    await u.clear(base);
    await u.type(base, 'https://staging2.example.com');
    await u.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true));
    const sent = api.calls.find((c) => c.method === 'PATCH')?.body as {
      apis: unknown;
      webApps: unknown;
    };
    expect(sent.apis).toEqual([
      {
        sourceId: 's1',
        baseUrl: 'https://pets.staging.example.com',
        defaultHeaders: { 'X-Key': '***' },
        variables: [{ name: 'petId', value: '7', secret: false }],
      },
    ]);
    expect(sent.webApps).toEqual([{ name: 'shop', url: 'https://shop.staging.example.com' }]);
  });

  it('replacing a secret sends the new value', async () => {
    const api = envServer(null, {
      'PATCH /api/environments/e1': ({ body }) => ({ body: { ...STAGING, ...(body as object) } }),
    });
    await renderApp('/settings/environments');
    const form = await screen.findByRole('form', { name: 'Edit Staging' });
    const u = userEvent.setup();
    await u.click(within(form).getByRole('button', { name: 'Replace apiToken' }));
    await u.type(within(form).getByLabelText('Variable 2 value'), 'tok-new-0005');
    await u.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true));
    const sent = api.calls.find((c) => c.method === 'PATCH')?.body as
      | { variables: unknown[] }
      | undefined;
    expect(sent?.variables).toContainEqual({
      name: 'apiToken',
      value: 'tok-new-0005',
      secret: true,
    });
  });

  it('shows the duplicate variable name inline', async () => {
    const api = envServer();
    await renderApp('/settings/environments');
    const form = await screen.findByRole('form', { name: 'Edit Staging' });
    const u = userEvent.setup();
    await u.click(within(form).getByRole('button', { name: 'Add variable' }));
    await u.type(within(form).getByLabelText('Variable 3 name'), 'region');
    await u.type(within(form).getByLabelText('Variable 3 value'), 'us-east');
    await u.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(await within(form).findByText('This name is already used.')).toBeInTheDocument();
    expect(within(form).getByLabelText('Variable 3 name')).toHaveAttribute('aria-invalid', 'true');
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  it('shows the duplicate environment name inline', async () => {
    envServer(null, {
      'PATCH /api/environments/e1': () => ({
        status: 409,
        body: {
          error: { code: 'CONFLICT', message: 'An environment with this name already exists.' },
        },
      }),
    });
    await renderApp('/settings/environments');
    const form = await screen.findByRole('form', { name: 'Edit Staging' });
    const u = userEvent.setup();
    const name = within(form).getByLabelText('Name');
    await u.clear(name);
    await u.type(name, 'Live');
    await u.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(
      await within(form).findByText('An environment with this name already exists.'),
    ).toBeInTheDocument();
    expect(name).toHaveAttribute('aria-invalid', 'true');
  });

  it("a save on an out-of-date copy says so and keeps the user's edits", async () => {
    const message =
      'Someone saved this environment after you opened it. Reload it to see their changes, then make yours again.';
    const api = envServer(null, {
      'PATCH /api/environments/e1': () => ({
        status: 412,
        body: { error: { code: 'PRECONDITION_FAILED', message } },
      }),
    });
    await renderApp('/settings/environments');
    const form = await screen.findByRole('form', { name: 'Edit Staging' });
    const u = userEvent.setup();
    const base = within(form).getByLabelText('Base URL');
    await u.clear(base);
    await u.type(base, 'https://mine.example.com');
    await u.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(message);
    expect(base).toHaveValue('https://mine.example.com');
    const sent = api.calls.find((c) => c.method === 'PATCH')?.body as {
      expectedUpdatedAt?: string;
    };
    expect(sent.expectedUpdatedAt).toBe(STAGING.updatedAt);
  });

  it('asks for confirmation on delete', async () => {
    const api = envServer(null, {
      'DELETE /api/environments/e1': () => ({ body: { ok: true } }),
    });
    await renderApp('/settings/environments');
    const form = await screen.findByRole('form', { name: 'Edit Staging' });
    const u = userEvent.setup();
    await u.click(within(form).getByRole('button', { name: 'Delete environment' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Staging?' });
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false);
    await u.click(within(dialog).getByRole('button', { name: 'Delete environment' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'DELETE')).toBe(true));
  });
});
