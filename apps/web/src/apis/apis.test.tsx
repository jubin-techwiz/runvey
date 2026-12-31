import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi, PERSONAL_WORKSPACE } from '@/test/fake-api.ts';
import {
  GET_ORDERS,
  LIVE,
  ORDER_ENDPOINTS,
  ORDERS_SOURCE,
  PASTED_SOURCE,
  STAGING,
} from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const notice = () =>
  within(screen.getByRole('region', { name: 'Notifications' })).findByRole('status');
const failure = (status: number, code: string, message: string) => () => ({
  status,
  body: { error: { code, message } },
});

// A workspace with the Orders API imported and Staging selected.
function apiServer(extra: Record<string, FakeHandler> = {}, selected: string | null = 'e1') {
  return installFakeApi({
    'GET /api/sources': () => ({ body: { sources: [ORDERS_SOURCE, PASTED_SOURCE] } }),
    'GET /api/apis': () => ({ body: { apis: ORDER_ENDPOINTS, total: ORDER_ENDPOINTS.length } }),
    'GET /api/apis/a1': () => ({ body: GET_ORDERS }),
    'GET /api/environments': () => ({ body: { environments: [STAGING, LIVE] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: selected } }),
    ...extra,
  });
}

describe('APIs list', () => {
  it('shows the API sources', async () => {
    apiServer();
    await renderApp('/apis');
    const table = await within(main()).findByRole('table', { name: 'APIs' });
    const row = within(table).getByRole('row', { name: /Orders service/ });
    expect(within(row).getByText('OpenAPI 3.1')).toBeInTheDocument();
    expect(within(row).getByText('3')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'Orders service' })).toHaveAttribute(
      'href',
      '/apis/s1',
    );
    expect(within(main()).getByRole('button', { name: 'Import API' })).not.toHaveAttribute(
      'aria-disabled',
    );
  });

  it('search narrows the list and says when nothing matches', async () => {
    apiServer();
    await renderApp('/apis');
    const u = userEvent.setup();
    const search = await within(main()).findByRole('searchbox', { name: 'Search APIs' });
    await u.type(search, 'legacy');
    expect(within(main()).queryByText('Orders service')).not.toBeInTheDocument();
    expect(within(main()).getByText('Users (legacy)')).toBeInTheDocument();
    await u.clear(search);
    await u.type(search, 'zzz');
    expect(within(main()).getByText('No APIs match "zzz".')).toBeInTheDocument();
  });

  it('empty state', async () => {
    await renderApp('/apis');
    expect(within(main()).getByRole('heading', { name: 'No APIs yet' })).toBeInTheDocument();
  });

  it('error state', async () => {
    installFakeApi({ 'GET /api/sources': failure(500, 'INTERNAL', 'Something broke.') });
    await renderApp('/apis');
    expect(await within(main()).findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent(
      'Something broke.',
    );
  });

  it('deletes an API after confirming', async () => {
    let sources: unknown[] = [ORDERS_SOURCE];
    const api = installFakeApi({
      'GET /api/sources': () => ({ body: { sources } }),
      'DELETE /api/sources/s1': () => {
        sources = [];
        return { body: { ok: true } };
      },
    });
    await renderApp('/apis');
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Actions for Orders service' }));
    await u.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Orders service?' });
    await u.click(within(dialog).getByRole('button', { name: 'Delete API' }));
    expect(await within(main()).findByRole('heading', { name: 'No APIs yet' })).toBeInTheDocument();
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(true);
  });
});

describe('import', () => {
  const openImport = async () => {
    const u = userEvent.setup();
    const [button] = await within(main()).findAllByRole('button', { name: 'Import API' });
    await u.click(button as HTMLElement);
    return { u, dialog: await screen.findByRole('dialog', { name: 'Import API' }) };
  };

  it('has URL, File, Paste and Postman tabs', async () => {
    await renderApp('/apis');
    const { dialog } = await openImport();
    const tabs = within(dialog)
      .getAllByRole('tab')
      .map((t) => t.textContent);
    expect(tabs).toEqual(['URL', 'File', 'Paste', 'Postman']);
  });

  it('imports from a URL and opens the new API', async () => {
    let imported = false;
    const api = apiServer({
      'GET /api/sources': () => ({ body: { sources: imported ? [ORDERS_SOURCE] : [] } }),
      'POST /api/imports/discover': () => ({
        body: {
          kind: 'definition',
          type: 'openapi',
          title: 'Orders',
          specVersion: 'OpenAPI 3.1',
          apiCount: 3,
        },
      }),
      'POST /api/imports': () => {
        imported = true;
        return { status: 201, body: { sourceId: 's1', apiCount: 3, warnings: [] } };
      },
    });
    const { router } = await renderApp('/apis');
    const { u, dialog } = await openImport();
    await u.type(
      within(dialog).getByLabelText('Definition or docs URL'),
      'https://orders.example.com/openapi.json',
    );
    await u.click(within(dialog).getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/apis/s1'));
    expect(await notice()).toHaveTextContent('Imported 3 endpoints');
    expect(api.calls.find((c) => c.path === '/api/imports')?.body).toEqual({
      url: 'https://orders.example.com/openapi.json',
    });
  });

  it('importing from /apis/import also opens the new API', async () => {
    apiServer({
      'GET /api/sources': () => ({ body: { sources: [ORDERS_SOURCE] } }),
      'POST /api/imports/discover': () => ({
        body: {
          kind: 'definition',
          type: 'openapi',
          title: 'Orders',
          specVersion: 'OpenAPI 3.1',
          apiCount: 3,
        },
      }),
      'POST /api/imports': () => ({
        status: 201,
        body: { sourceId: 's1', apiCount: 3, warnings: [] },
      }),
    });
    const { router } = await renderApp('/apis/import');
    const u = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Import API' });
    await u.type(
      within(dialog).getByLabelText('Definition or docs URL'),
      'https://orders.example.com/openapi.json',
    );
    await u.click(within(dialog).getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/apis/s1'));
    await new Promise((r) => setTimeout(r, 50));
    expect(router.state.location.pathname).toBe('/apis/s1');
  });

  it('lets you choose when the page lists several definitions', async () => {
    const api = apiServer({
      'POST /api/imports/discover': () => ({
        body: {
          kind: 'groups',
          primaryName: 'public',
          groups: [
            { name: 'public', url: 'https://docs.example.com/v3/api-docs/public' },
            { name: 'internal', url: 'https://docs.example.com/v3/api-docs/internal' },
          ],
        },
      }),
      'POST /api/imports': () => ({
        status: 201,
        body: { sourceId: 's1', apiCount: 3, warnings: [] },
      }),
    });
    await renderApp('/apis');
    const { u, dialog } = await openImport();
    await u.type(
      within(dialog).getByLabelText('Definition or docs URL'),
      'https://docs.example.com/swagger-ui/',
    );
    await u.click(within(dialog).getByRole('button', { name: 'Import' }));
    const choices = await within(dialog).findByRole('radiogroup', { name: 'Found 2 definitions' });
    expect(within(choices).getByRole('radio', { name: /public/ })).toBeChecked();
    await u.click(within(choices).getByRole('radio', { name: /internal/ }));
    await u.click(within(dialog).getByRole('button', { name: 'Import' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path === '/api/imports')?.body).toEqual({
        url: 'https://docs.example.com/v3/api-docs/internal',
      }),
    );
  });

  it('shows server errors inline', async () => {
    apiServer({
      'POST /api/imports/discover': failure(
        400,
        'BLOCKED_DESTINATION',
        "That address isn't allowed. Runvey never connects to cloud metadata or link-local addresses.",
      ),
    });
    await renderApp('/apis');
    const { u, dialog } = await openImport();
    await u.type(
      within(dialog).getByLabelText('Definition or docs URL'),
      'http://169.254.169.254/latest',
    );
    await u.click(within(dialog).getByRole('button', { name: 'Import' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      "That address isn't allowed.",
    );
  });

  it('imports pasted text', async () => {
    const api = apiServer({
      'POST /api/imports': () => ({
        status: 201,
        body: { sourceId: 's1', apiCount: 1, warnings: [] },
      }),
    });
    await renderApp('/apis');
    const { u, dialog } = await openImport();
    await u.click(within(dialog).getByRole('tab', { name: 'Paste' }));
    const box = within(dialog).getByLabelText('Definition');
    await u.click(box);
    await u.paste('openapi: 3.1.0');
    await u.click(within(dialog).getByRole('button', { name: 'Import' }));
    expect(await notice()).toHaveTextContent('Imported 1 endpoint');
    expect(api.calls.find((c) => c.path === '/api/imports')?.body).toEqual({
      content: 'openapi: 3.1.0',
    });
  });

  it('imports a file', async () => {
    const api = apiServer({
      'POST /api/imports': () => ({
        status: 201,
        body: { sourceId: 's1', apiCount: 3, warnings: [] },
      }),
    });
    await renderApp('/apis');
    const { u, dialog } = await openImport();
    await u.click(within(dialog).getByRole('tab', { name: 'File' }));
    const file = new File(['{"openapi":"3.1.0"}'], 'orders.json', { type: 'application/json' });
    await u.upload(within(dialog).getByLabelText('Definition file'), file);
    await u.click(within(dialog).getByRole('button', { name: 'Import' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path === '/api/imports')?.body).toEqual({
        content: '{"openapi":"3.1.0"}',
        fileName: 'orders.json',
      }),
    );
  });
});

describe('API detail', () => {
  it('shows the header and endpoints', async () => {
    apiServer();
    await renderApp('/apis/s1');
    expect(
      await within(main()).findByRole('heading', { level: 1, name: 'Orders service' }),
    ).toBeInTheDocument();
    expect(await within(main()).findByText('https://staging.example.com')).toBeInTheDocument();
    expect(within(main()).getByText('from Staging')).toBeInTheDocument();
    const tabs = within(main())
      .getAllByRole('tab')
      .map((t) => t.textContent);
    expect(tabs.slice(0, 3)).toEqual(['Endpoints', 'Try', 'Changes']);
    const table = await within(main()).findByRole('table', { name: 'Endpoints' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
  });

  it('filters endpoints by text and tag', async () => {
    apiServer();
    await renderApp('/apis/s1');
    const table = await within(main()).findByRole('table', { name: 'Endpoints' });
    const u = userEvent.setup();
    await u.type(within(main()).getByRole('searchbox', { name: 'Filter endpoints' }), 'customer');
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    await u.clear(within(main()).getByRole('searchbox', { name: 'Filter endpoints' }));
    await u.selectOptions(within(main()).getByLabelText('Tag'), 'orders');
    expect(within(table).getAllByRole('row')).toHaveLength(3);
  });

  it('j, k and Enter open the inspector', async () => {
    apiServer();
    await renderApp('/apis/s1');
    await within(main()).findByRole('table', { name: 'Endpoints' });
    fireEvent.keyDown(document.body, { key: 'j' });
    fireEvent.keyDown(document.body, { key: 'j' });
    fireEvent.keyDown(document.body, { key: 'k' });
    expect(document.activeElement).toHaveAccessibleName('GET /orders');
    const u = userEvent.setup();
    await u.keyboard('{Enter}');
    const inspector = await screen.findByRole('complementary', { name: 'Endpoint GET /orders' });
    expect(
      await within(inspector).findByText('Returns the orders, newest first.'),
    ).toBeInTheDocument();
    expect(within(inspector).getByText('status')).toBeInTheDocument();
  });

  it('not found', async () => {
    apiServer();
    await renderApp('/apis/nope');
    expect(
      await within(main()).findByRole('heading', { name: 'API not found' }),
    ).toBeInTheDocument();
    expect(within(main()).getByRole('link', { name: 'Go to APIs' })).toHaveAttribute(
      'href',
      '/apis',
    );
  });

  it('an API without endpoints says so', async () => {
    apiServer({ 'GET /api/apis': () => ({ body: { apis: [], total: 0 } }) });
    await renderApp('/apis/s2');
    expect(
      await within(main()).findByRole('heading', { name: 'No endpoints' }),
    ).toBeInTheDocument();
  });

  it('endpoint load error', async () => {
    apiServer({ 'GET /api/apis': failure(500, 'INTERNAL', 'Something broke.') });
    await renderApp('/apis/s1');
    expect(await within(main()).findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent(
      'Something broke.',
    );
  });
});

describe('try', () => {
  const tryResponse = (over: object = {}) => ({
    status: 200,
    statusText: 'OK',
    headers: { 'content-type': 'application/json' },
    body: '{"id":"ord_1042","status":"paid"}',
    bodyEncoding: 'text',
    durationMs: 182,
    sizeBytes: 1434,
    truncated: false,
    request: { method: 'GET', url: 'https://staging.example.com/orders', headers: {} },
    environmentId: 'e1',
    warnings: [],
    ...over,
  });

  it('sends with the selected environment and shows the response', async () => {
    const api = apiServer({ 'POST /api/try': () => ({ body: tryResponse() }) });
    await renderApp('/apis/s1?tab=try&endpoint=a1');
    const u = userEvent.setup();
    expect(await within(main()).findByLabelText('URL')).toHaveValue('/orders');
    await u.click(within(main()).getByRole('button', { name: 'Send' }));
    expect(await within(main()).findByText('200 OK')).toBeInTheDocument();
    expect(within(main()).getByText('182 ms')).toBeInTheDocument();
    expect(within(main()).getByText('1.4 KB')).toBeInTheDocument();
    const body = await within(main()).findByLabelText('Response body');
    expect(body).toHaveAttribute('data-readonly', 'true');
    expect(body.textContent).toContain('"id": "ord_1042"');
    expect(api.calls.find((c) => c.path === '/api/try')?.body).toMatchObject({
      apiId: 'a1',
      method: 'GET',
      url: '/orders',
      environmentId: 'e1',
    });
  });

  it('the keyboard shortcut sends once while a request is in flight', async () => {
    let release: () => void = () => {};
    const api = apiServer({
      'POST /api/try': () =>
        new Promise((resolve) => {
          release = () => resolve({ body: tryResponse() });
        }),
    });
    await renderApp('/apis/s1?tab=try&endpoint=a1');
    const u = userEvent.setup();
    await u.click(await within(main()).findByLabelText('URL'));
    await u.keyboard('{Control>}{Enter}{/Control}');
    await within(main()).findByRole('button', { name: 'Sending…' });
    await u.keyboard('{Control>}{Enter}{/Control}');
    release();
    expect(await within(main()).findByText('200 OK')).toBeInTheDocument();
    expect(api.calls.filter((c) => c.path === '/api/try')).toHaveLength(1);
  });

  it('production confirm names the environment, method and URL', async () => {
    const api = apiServer({ 'POST /api/try': () => ({ body: tryResponse() }) }, 'e2');
    await renderApp('/apis/s1?tab=try&endpoint=a1');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Send' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Send GET https://api.example.com/orders to Live?',
    });
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(api.calls.some((c) => c.path === '/api/try')).toBe(false);
    await u.click(within(dialog).getByRole('button', { name: 'Send to Live' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path === '/api/try')?.body).toMatchObject({
        environmentId: 'e2',
        confirmProduction: true,
      }),
    );
  });

  it('path parameter rows follow the URL', async () => {
    apiServer();
    await renderApp('/apis/s1?tab=try&endpoint=a1');
    const u = userEvent.setup();
    const url = await within(main()).findByLabelText('URL');
    // In user.type, "{{" types one "{".
    const typeUrl = async (text: string) => {
      await u.clear(url);
      await u.type(url, text.replaceAll('{', '{{'));
      expect(url).toHaveValue(text);
    };
    await u.click(within(main()).getByRole('tab', { name: /Path/ }));
    await typeUrl('/orders/{orderId}/items/{itemId}');
    expect(within(main()).getByLabelText('Path parameter orderId')).toBeInTheDocument();
    expect(within(main()).getByLabelText('Path parameter itemId')).toBeInTheDocument();
    await typeUrl('/orders/{orderId}');
    expect(within(main()).getByLabelText('Path parameter orderId')).toBeInTheDocument();
    expect(within(main()).queryByLabelText('Path parameter itemId')).toBeNull();
    // {{variables}} come from the environment; they are not path parameters
    await typeUrl('/orders/{{orderId}}');
    expect(within(main()).queryByLabelText('Path parameter orderId')).toBeNull();
  });

  it('try sends path parameters', async () => {
    const api = apiServer({
      'GET /api/apis/a3': () => ({
        body: {
          ...GET_ORDERS,
          ...ORDER_ENDPOINTS[2],
          parameters: [
            {
              name: 'customerId',
              in: 'path',
              required: true,
              description: null,
              schema: { type: 'string' },
              example: 'cus_1',
            },
          ],
        },
      }),
      'POST /api/try': () => ({ body: tryResponse() }),
    });
    await renderApp('/apis/s1?tab=try&endpoint=a3');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('tab', { name: /Path/ }));
    const param = within(main()).getByLabelText('Path parameter customerId');
    expect(param).toHaveValue('cus_1');
    await u.clear(param);
    await u.type(param, 'cus_42');
    await u.click(within(main()).getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path === '/api/try')?.body).toMatchObject({
        url: '/customers/{customerId}',
        pathParams: { customerId: 'cus_42' },
      }),
    );
  });

  it('a POST with a body schema but no example starts with a sample body', async () => {
    const api = apiServer({
      'GET /api/apis/a3': () => ({
        body: {
          ...GET_ORDERS,
          ...ORDER_ENDPOINTS[2],
          method: 'POST',
          path: '/orders',
          parameters: [],
          requestBody: {
            required: true,
            contentType: 'application/json',
            schema: {
              type: 'object',
              properties: { item: { type: 'string' }, quantity: { type: 'integer', minimum: 1 } },
            },
            example: null,
          },
        },
      }),
      'POST /api/try': () => ({ body: tryResponse() }),
    });
    await renderApp('/apis/s1?tab=try&endpoint=a3');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Send' }));
    await waitFor(() => {
      const sent = api.calls.find((c) => c.path === '/api/try')?.body as { body?: string };
      expect(JSON.parse(sent?.body ?? 'null')).toEqual({ item: 'string', quantity: 1 });
    });
  });

  it('viewers do not see Try or Run', async () => {
    apiServer({
      'GET /api/workspaces': () => ({
        body: { workspaces: [{ ...PERSONAL_WORKSPACE, role: 'viewer' }] },
      }),
    });
    await renderApp('/apis/s1?endpoint=a1');
    await within(main()).findByRole('tab', { name: 'Endpoints' });
    expect(within(main()).queryByRole('tab', { name: 'Try' })).toBeNull();
    expect(within(main()).queryByRole('button', { name: /Try/ })).toBeNull();
  });

  it('a truncated response says so', async () => {
    apiServer({
      'POST /api/try': () => ({
        body: tryResponse({ truncated: true, sizeBytes: 25 * 1024 * 1024 }),
      }),
    });
    await renderApp('/apis/s1?tab=try&endpoint=a1');
    await userEvent.setup().click(await within(main()).findByRole('button', { name: 'Send' }));
    expect(await within(main()).findByText('Response truncated at 25 MB')).toBeInTheDocument();
  });

  it('a failed request is explained', async () => {
    apiServer({
      'POST /api/try': failure(
        400,
        'FETCH_FAILED',
        "staging.example.com didn't answer within 30 s.",
      ),
    });
    await renderApp('/apis/s1?tab=try&endpoint=a1');
    await userEvent.setup().click(await within(main()).findByRole('button', { name: 'Send' }));
    expect(await within(main()).findByRole('alert')).toHaveTextContent(
      "didn't answer within 30 s.",
    );
  });
});

describe('changes', () => {
  const preview = {
    previewId: 'p1',
    expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    warnings: [],
    changes: {
      unchanged: false,
      added: [],
      removed: [{ method: 'GET', path: '/orders/export', usage: { tests: [] } }],
      changed: [
        {
          method: 'GET',
          path: '/orders',
          level: 'non-breaking',
          details: [
            {
              level: 'non-breaking',
              code: 'param-added',
              message: 'New optional query parameter status.',
            },
          ],
          usage: { tests: [] },
        },
        {
          method: 'POST',
          path: '/orders',
          level: 'breaking',
          details: [
            {
              level: 'breaking',
              code: 'body-required',
              message: 'Request body: new required field channel (string).',
            },
          ],
          usage: { tests: [] },
        },
      ],
      edited: [
        {
          method: 'GET',
          path: '/customers/{customerId}',
          inSpec: true,
          details: [],
          usage: { tests: [] },
        },
      ],
      counts: { added: 0, removed: 1, changed: 2, edited: 1, breaking: 2, removedInUse: 0 },
      truncated: false,
    },
  };

  it('lists breaking changes first and applies them', async () => {
    let endpointLoads = 0;
    const api = apiServer({
      'POST /api/sources/s1/reimport/preview': () => ({ body: preview }),
      'POST /api/sources/s1/reimport/apply': () => ({
        body: { sourceId: 's1', apiCount: 2, warnings: [] },
      }),
      'GET /api/apis': () => {
        endpointLoads++;
        return { body: { apis: ORDER_ENDPOINTS, total: 3 } };
      },
    });
    const { router } = await renderApp('/apis/s1');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Re-import' }));
    const review = await within(main()).findByRole('region', { name: 'Re-import found 3 changes' });
    const headings = within(review)
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
    expect(headings).toEqual(['Breaking', 'Non-breaking']);
    const breaking = within(review).getByRole('list', { name: 'Breaking' });
    expect(
      within(breaking)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      expect.stringContaining('/orders/export'),
      expect.stringContaining('new required field channel'),
    ]);
    const keep = within(review).getByRole('checkbox', { name: 'Keep my edits' });
    expect(keep).toBeChecked();
    const before = endpointLoads;
    await u.click(within(review).getByRole('button', { name: 'Apply changes' }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ tab: 'endpoints' }));
    expect(api.calls.find((c) => c.path.endsWith('/reimport/apply'))?.body).toEqual({
      previewId: 'p1',
      keepEdited: true,
    });
    await waitFor(() => expect(endpointLoads).toBeGreaterThan(before));
  });

  it('an expired comparison can be compared again and applied', async () => {
    let previews = 0;
    let applies = 0;
    apiServer({
      'POST /api/sources/s1/reimport/preview': () => ({
        body: { ...preview, previewId: `p${++previews}` },
      }),
      'POST /api/sources/s1/reimport/apply': () =>
        ++applies === 1
          ? failure(410, 'GONE', 'This comparison has expired. Compare again.')()
          : { body: { sourceId: 's1', apiCount: 2, warnings: [] } },
    });
    await renderApp('/apis/s1');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Re-import' }));
    await u.click(await within(main()).findByRole('button', { name: 'Apply changes' }));
    expect(await within(main()).findByRole('alert')).toHaveTextContent('expired');
    await u.click(within(main()).getByRole('button', { name: 'Compare again' }));
    expect(await within(main()).findByRole('button', { name: 'Apply changes' })).toBeEnabled();
    expect(within(main()).queryByRole('alert')).toBeNull();
    expect(previews).toBe(2);
  });

  it('a file or pasted API asks for the new version', async () => {
    const api = apiServer({ 'POST /api/sources/s2/reimport/preview': () => ({ body: preview }) });
    await renderApp('/apis/s2');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Re-import' }));
    const dialog = await screen.findByRole('dialog', { name: 'Re-import Users (legacy)' });
    await u.click(within(dialog).getByLabelText('Definition'));
    await u.paste('swagger: "2.0"');
    await u.click(within(dialog).getByRole('button', { name: 'Compare' }));
    await within(main()).findByRole('region', { name: 'Re-import found 3 changes' });
    expect(api.calls.find((c) => c.path.endsWith('/reimport/preview'))?.body).toEqual({
      content: 'swagger: "2.0"',
    });
  });
});

describe('tests using an API', () => {
  const usedBy = {
    id: 't1',
    kind: 'test-case',
    name: 'List orders works',
    tags: [],
    detail: 'GET /orders',
    apiId: 'a1',
    lastRun: { id: 'r1', status: 'passed', finishedAt: '2026-12-27T10:00:00.000Z' },
    updatedAt: '2026-12-27T10:00:00.000Z',
  };

  it('tests using an API are listed', async () => {
    const api = apiServer({
      'GET /api/tests': (call) => ({
        body: call.path.includes('apiId=a1')
          ? { tests: [usedBy], total: 1 }
          : { tests: [], total: 0 },
      }),
      'POST /api/runs': () => ({ status: 202, body: { runId: 'r2' } }),
    });
    await renderApp('/apis/s1?tab=tests&endpoint=a1');
    const list = await within(main()).findByRole('table', { name: 'Tests using GET /orders' });
    expect(within(list).getByRole('link', { name: 'List orders works' })).toHaveAttribute(
      'href',
      '/tests/t1?kind=test-case',
    );
    expect(within(list).getByText('Passed')).toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(within(list).getByRole('button', { name: 'Run List orders works' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'POST' && c.path === '/api/runs')?.body).toEqual({
        target: { kind: 'test-case', id: 't1' },
      }),
    );
    // another endpoint with none
    await u.selectOptions(within(main()).getByRole('combobox', { name: 'Endpoint' }), 'a2');
    expect(await within(main()).findByText('No tests use POST /orders yet.')).toBeInTheDocument();
  });

  it('create test from the inspector opens it', async () => {
    const api = apiServer({
      'POST /api/tests/from-apis': () => ({ status: 201, body: { tests: [usedBy] } }),
      'GET /api/test-cases/t1': () => ({
        body: {
          id: 't1',
          name: 'List orders works',
          description: '',
          tags: [],
          apiId: 'a1',
          environmentId: null,
          request: { method: 'GET', url: '/orders', pathParams: {}, query: {}, headers: {} },
          assertions: [],
          createdAt: '2026-12-27T10:00:00.000Z',
          updatedAt: '2026-12-27T10:00:00.000Z',
        },
      }),
    });
    const { router } = await renderApp('/apis/s1?endpoint=a1');
    await userEvent
      .setup()
      .click(await within(main()).findByRole('button', { name: 'Create test' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/tests/t1'));
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ apiIds: ['a1'] });
    expect((await notice()).textContent).toBe('Created a test from GET /orders');
  });
});
