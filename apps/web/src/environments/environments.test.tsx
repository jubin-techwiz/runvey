import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, PERSONAL_WORKSPACE } from '@/test/fake-api.ts';
import { LIVE, ORDERS_SOURCE, STAGING } from '@/test/fixtures.ts';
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

  it('the secrets note links to its help section', async () => {
    installFakeApi({});
    await renderApp('/settings/environments');
    const u = userEvent.setup();
    await u.click(
      (await within(main()).findAllByRole('button', { name: 'Add environment' }))[0] as HTMLElement,
    );
    const form = await screen.findByRole('form', { name: 'New environment' });
    expect(within(form).getByRole('link', { name: 'Learn more about secrets' })).toHaveAttribute(
      'href',
      '/help/environments-and-secrets#secrets',
    );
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
    await u.type(within(form).getByLabelText('Fallback base URL'), 'https://staging.example.com');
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
    const base = within(form).getByLabelText('Fallback base URL');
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
    const base = within(form).getByLabelText('Fallback base URL');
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
    const base = within(form).getByLabelText('Fallback base URL');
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

describe('environment settings for each API, web apps and Duplicate', () => {
  const NO_FALLBACK = { ...STAGING, baseUrl: '' };
  const patched = (api: { calls: { method: string; body?: unknown }[] }) =>
    api.calls.find((c) => c.method === 'PATCH')?.body as {
      apis: unknown;
      webApps: unknown;
    };
  const server = (env: object, extra: Record<string, FakeHandler> = {}) =>
    installFakeApi({
      'GET /api/environments': () => ({ body: { environments: [env, LIVE] } }),
      'GET /api/sources': () => ({ body: { sources: [ORDERS_SOURCE] } }),
      'PATCH /api/environments/e1': ({ body }) => ({ body: { ...env, ...(body as object) } }),
      ...extra,
    });
  const editForm = () => screen.findByRole('form', { name: 'Edit Staging' });

  it('the base URL is the fallback for every API without its own', async () => {
    server(STAGING);
    await renderApp('/settings/environments');
    const form = await editForm();
    const fallback = within(form).getByLabelText('Fallback base URL');
    expect(fallback).toHaveValue('https://staging.example.com');
    expect(fallback).toHaveAccessibleDescription(
      'Used by every API that has no URL of its own here.',
    );
    expect(await within(form).findByLabelText('Orders service base URL')).toHaveAttribute(
      'placeholder',
      'Uses the fallback: https://staging.example.com',
    );
  });

  it('lists each imported API with its own URL, and saving one sends it', async () => {
    const api = server(NO_FALLBACK);
    await renderApp('/settings/environments');
    const form = await editForm();
    const apis = within(form).getByRole('region', { name: 'APIs' });
    const url = await within(apis).findByLabelText('Orders service base URL');
    expect(url).toHaveAttribute('placeholder', 'Uses its own URL: https://orders.example.com');
    const u = userEvent.setup();
    await u.type(url, 'https://orders.qa.example.com');
    await u.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(patched(api).apis).toEqual([
      {
        sourceId: 's1',
        baseUrl: 'https://orders.qa.example.com',
        defaultHeaders: {},
        variables: [],
      },
    ]);
  });

  it("an API's own headers and variables open under it", async () => {
    const withRow = {
      ...NO_FALLBACK,
      apis: [
        {
          sourceId: 's1',
          sourceName: 'Orders service',
          baseUrl: 'https://orders.qa.example.com',
          defaultHeaders: { Authorization: '***' },
          variables: [{ name: 'orderKey', value: '7', secret: false }],
        },
      ],
    };
    const api = server(withRow);
    await renderApp('/settings/environments');
    const form = await editForm();
    const toggle = await within(form).findByRole('button', { name: /1 header · 1 variable/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const u = userEvent.setup();
    await u.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const value = within(form).getByLabelText('Orders service variable 1 value');
    await u.clear(value);
    await u.type(value, '8');
    await u.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(patched(api).apis).toEqual([
      {
        sourceId: 's1',
        baseUrl: 'https://orders.qa.example.com',
        defaultHeaders: { Authorization: '***' },
        variables: [{ name: 'orderKey', value: '8', secret: false }],
      },
    ]);
  });

  it('web apps are added and removed, and a name is used once', async () => {
    const api = server(STAGING);
    await renderApp('/settings/environments');
    const form = await editForm();
    const u = userEvent.setup();
    const add = within(form).getByRole('button', { name: 'Add web app' });
    await u.click(add);
    await u.type(within(form).getByLabelText('Web app 1 name'), 'shop');
    await u.type(within(form).getByLabelText('Web app 1 URL'), 'https://qa.shop.example.com');
    await u.click(add);
    await u.type(within(form).getByLabelText('Web app 2 name'), 'Shop');
    await u.type(within(form).getByLabelText('Web app 2 URL'), 'https://qa.admin.example.com');
    await u.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(await within(form).findByText('This name is already used.')).toBeInTheDocument();
    expect(within(form).getByLabelText('Web app 2 name')).toHaveAttribute('aria-invalid', 'true');
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false);
    await u.click(within(form).getByRole('button', { name: 'Remove web app Shop' }));
    await u.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(patched(api).webApps).toEqual([{ name: 'shop', url: 'https://qa.shop.example.com' }]);
  });

  it("the server's name clash shows on the web app", async () => {
    server(STAGING, {
      'PATCH /api/environments/e1': () => ({
        status: 400,
        body: {
          error: {
            code: 'VALIDATION_FAILED',
            message: "A variable and a web app can't both be called region.",
          },
        },
      }),
    });
    await renderApp('/settings/environments');
    const form = await editForm();
    const u = userEvent.setup();
    await u.click(within(form).getByRole('button', { name: 'Add web app' }));
    await u.type(within(form).getByLabelText('Web app 1 name'), 'region');
    await u.type(within(form).getByLabelText('Web app 1 URL'), 'https://qa.shop.example.com');
    await u.click(within(form).getByRole('button', { name: 'Save changes' }));
    const name = within(form).getByLabelText('Web app 1 name');
    await waitFor(() => expect(name).toHaveAttribute('aria-invalid', 'true'));
    expect(name).toHaveAccessibleDescription(
      "A variable and a web app can't both be called region.",
    );
  });

  it('environment headers say where a token for one API belongs', async () => {
    server(STAGING);
    await renderApp('/settings/environments');
    const form = await editForm();
    expect(
      within(form).getByText(/A token for one API belongs on that API's row\./),
    ).toBeInTheDocument();
  });

  it('Duplicate creates and opens the copy, whose secrets need a value', async () => {
    const copy = {
      ...STAGING,
      id: 'e3',
      name: 'Staging copy',
      variables: [
        { name: 'region', value: 'eu-west', secret: false },
        { name: 'apiToken', value: '', secret: true, needsValue: true },
      ],
    };
    let environments: object[] = [STAGING, LIVE];
    const api = installFakeApi({
      'GET /api/environments': () => ({ body: { environments } }),
      'POST /api/environments/e1/duplicate': () => {
        environments = [...environments, copy];
        return { status: 201, body: copy };
      },
    });
    await renderApp('/settings/environments');
    const form = await editForm();
    const u = userEvent.setup();
    await u.click(within(form).getByRole('button', { name: 'Duplicate' }));
    const opened = await screen.findByRole('form', { name: 'Edit Staging copy' });
    expect(within(opened).getByText('Needs a value')).toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(within(main()).getByRole('link', { name: /Staging copy/ })).toHaveAttribute(
      'aria-current',
    );
  });

  it("an editor can't move where an environment's secrets go", async () => {
    installFakeApi({
      'GET /api/workspaces': () => ({
        body: { workspaces: [{ ...PERSONAL_WORKSPACE, role: 'editor' }] },
      }),
      'GET /api/environments': () => ({
        body: {
          environments: [{ ...STAGING, webApps: [{ name: 'shop', url: 'https://s.example' }] }],
        },
      }),
      'GET /api/sources': () => ({ body: { sources: [ORDERS_SOURCE] } }),
    });
    await renderApp('/settings/environments');
    const form = await editForm();
    expect(
      within(form).getByText(
        "Only admins change where this environment's secrets go. You can still edit names, values and headers.",
      ),
    ).toBeInTheDocument();
    expect(within(form).getByLabelText('Fallback base URL')).toHaveAttribute('readonly');
    expect(await within(form).findByLabelText('Orders service base URL')).toHaveAttribute(
      'readonly',
    );
    expect(within(form).getByLabelText('Web app 1 URL')).toHaveAttribute('readonly');
    expect(within(form).queryByRole('button', { name: 'Add web app' })).not.toBeInTheDocument();
    // Names, values and headers stay editable.
    expect(within(form).getByLabelText('Name')).not.toHaveAttribute('readonly');
  });
});

describe('where each API and web app points', () => {
  const NO_URL_SOURCE = { ...ORDERS_SOURCE, id: 's9', name: 'Payments', detectedBaseUrl: null };
  const QA = {
    ...STAGING,
    id: 'e-qa',
    name: 'QA',
    baseUrl: '',
    apis: [
      {
        sourceId: 's1',
        sourceName: 'Orders service',
        baseUrl: 'https://orders.qa.example.com/v1',
        defaultHeaders: {},
        variables: [],
      },
    ],
    webApps: [{ name: 'shop', url: 'https://qa.shop.example.com' }],
  };
  const grid = () =>
    installFakeApi({
      'GET /api/environments': () => ({ body: { environments: [QA, STAGING, LIVE] } }),
      'GET /api/sources': () => ({ body: { sources: [ORDERS_SOURCE, NO_URL_SOURCE] } }),
    });
  const cellsOf = (el: HTMLElement) =>
    within(el)
      .getAllByRole('link')
      .map((a) => a.textContent?.trim());

  it('a row per API and web app, a column per environment', async () => {
    grid();
    await renderApp('/settings/environments');
    const table = await screen.findByRole('table', { name: 'Where each API and web app points' });
    const heads = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(heads).toEqual(['API or web app', 'QA', 'Staging', 'LiveProduction']);
    const rows = within(table)
      .getAllByRole('rowheader')
      .map((h) => h.textContent);
    expect(rows).toEqual(['Orders serviceAPI', 'PaymentsAPI', 'shopWeb app']);
    expect(cellsOf(table)).toEqual([
      'orders.qa.example.com',
      'Uses fallback',
      'Uses fallback',
      'Not set',
      'Uses fallback',
      'Uses fallback',
      'qa.shop.example.com',
      'Not set',
      'Not set',
    ]);
  });

  it('an API with no row and no fallback uses its own URL', async () => {
    installFakeApi({
      'GET /api/environments': () => ({ body: { environments: [{ ...STAGING, baseUrl: '' }] } }),
      'GET /api/sources': () => ({ body: { sources: [ORDERS_SOURCE] } }),
    });
    await renderApp('/settings/environments');
    const table = await screen.findByRole('table', { name: 'Where each API and web app points' });
    expect(cellsOf(table)).toEqual(['Uses its own URL']);
  });

  it("each cell opens that environment's settings", async () => {
    grid();
    await renderApp('/settings/environments');
    const table = await screen.findByRole('table', { name: 'Where each API and web app points' });
    const cell = within(table).getByRole('link', { name: /Orders service in QA/ });
    expect(cell).toHaveAttribute('href', expect.stringContaining('env=e-qa'));
    expect(within(table).getByRole('link', { name: /shop in Staging: Not set/ })).toHaveAttribute(
      'href',
      expect.stringContaining('env=e1'),
    );
  });

  it('narrow screens get the same cells as a list per API', async () => {
    grid();
    await renderApp('/settings/environments');
    const table = await screen.findByRole('table', { name: 'Where each API and web app points' });
    const list = screen.getByRole('list', { name: 'Environments by API' });
    expect(cellsOf(list)).toEqual(cellsOf(table));
    expect(within(list).getAllByRole('listitem').length).toBeGreaterThanOrEqual(3);
  });

  it('no grid without environments', async () => {
    installFakeApi({});
    await renderApp('/settings/environments');
    expect(await screen.findByText('No environments yet')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Where each API and web app points' })).toBeNull();
  });
});
