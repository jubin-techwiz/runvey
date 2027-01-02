import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { STAGING } from '@/test/fixtures.ts';
import { created, REVIEW, recordingServer, toReview, toSave } from '@/test/recording-fixtures.ts';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');

// Holds the recorded password already, and is where the recording was made.
const SHOP = {
  ...STAGING,
  id: 'e3',
  name: 'Shop',
  baseUrl: 'https://shop.example',
  variables: [{ name: 'password', value: '***', secret: true }],
};

const environments = () => ({ body: { environments: [STAGING, SHOP] } });
const index = (api: ReturnType<typeof recordingServer>, method: string, path: string) =>
  api.calls.findIndex((c) => c.method === method && c.path === path);

describe('recorder save stage', () => {
  it('the recorded password is saved to the picked environment before the workflow', async () => {
    const api = recordingServer({
      'GET /api/environments': environments,
      'POST /api/recordings/rec1/secrets': () => ({ body: { saved: ['password'], kept: [] } }),
    });
    const u = await toReview(api);
    await toSave(u);
    expect(within(main()).getByLabelText('Environment')).toHaveValue('e1');
    const keep = within(main()).getByRole('checkbox', {
      name: /Save the recorded \{\{password\}\} to Staging/,
    });
    expect(keep).toBeChecked();
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(created(api)).toBeDefined());
    const secrets = api.calls.find((c) => c.path === '/api/recordings/rec1/secrets');
    expect(secrets?.body).toEqual({ environmentId: 'e1', names: ['password'] });
    expect(index(api, 'POST', '/api/recordings/rec1/secrets')).toBeLessThan(
      index(api, 'POST', '/api/workflows'),
    );
  });

  it('a name the environment already has is left alone', async () => {
    const api = recordingServer({ 'GET /api/environments': environments });
    const u = await toReview(api);
    await toSave(u);
    await u.selectOptions(within(main()).getByLabelText('Environment'), 'e3');
    expect(
      within(main()).getByText(/Shop already has a secret named \{\{password\}\}/),
    ).toBeInTheDocument();
    expect(within(main()).queryByRole('checkbox', { name: /Save the recorded/ })).toBeNull();
    // The recording was made on the environment's own host: no warning.
    expect(within(main()).queryByText(/isn't one of Shop's hosts/)).toBeNull();
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(created(api)).toBeDefined());
    expect(api.calls.some((c) => c.path === '/api/recordings/rec1/secrets')).toBe(false);
  });

  it('a host outside the environment warns and can be added to its trusted hosts', async () => {
    const api = recordingServer({
      'GET /api/environments': environments,
      'PATCH /api/environments/e1': (call) => ({
        body: { ...STAGING, ...(call.body as object), updatedAt: '2026-12-30T11:00:00.000Z' },
      }),
    });
    const u = await toReview(api);
    await toSave(u);
    // The web app offer comes first; declining it brings back the trusted-host offer.
    expect(within(main()).queryByRole('note')).toBeNull();
    await u.click(within(main()).getByRole('button', { name: 'Keep full URLs' }));
    const note = within(main()).getByRole('note');
    expect(note).toHaveTextContent(
      "shop.example isn't one of Staging's hosts, so its secrets won't be typed there.",
    );
    await u.click(
      within(note).getByRole('button', { name: "Add shop.example to Staging's trusted hosts" }),
    );
    expect(
      await within(main()).findByText("shop.example is one of Staging's trusted hosts now."),
    ).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      trustedHosts: ['shop.example'],
      expectedUpdatedAt: STAGING.updatedAt,
    });
  });

  it('the workflow is saved with the picked environment', async () => {
    const api = recordingServer({ 'GET /api/environments': environments });
    const u = await toReview(api);
    await toSave(u);
    await u.selectOptions(within(main()).getByLabelText('Environment'), '');
    expect(
      within(main()).getByText(/Pick an environment to keep the password in\./),
    ).toBeInTheDocument();
    await u.selectOptions(within(main()).getByLabelText('Environment'), 'e3');
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(created(api)).toBeDefined());
    expect(created(api).environmentId).toBe('e3');
  });

  it('the recording is deleted after saving', async () => {
    const api = recordingServer({
      'GET /api/environments': environments,
      'POST /api/recordings/rec1/secrets': () => ({ body: { saved: ['password'], kept: [] } }),
      // Best effort: a failure doesn't stop the person reaching their new workflow.
      'DELETE /api/recordings/rec1': () => ({
        status: 500,
        body: { error: { code: 'INTERNAL', message: 'Something went wrong.' } },
      }),
    });
    const u = await toReview(api);
    await toSave(u);
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(u.router.state.location.pathname).toBe('/tests/w9'));
    expect(index(api, 'DELETE', '/api/recordings/rec1')).toBeGreaterThan(
      index(api, 'POST', '/api/workflows'),
    );
  });
});

// QA knows the shop by name; the recording also visits a payment site and a look-alike host.
const QA = {
  ...STAGING,
  id: 'e4',
  name: 'QA',
  webApps: [{ name: 'shop', url: 'https://shop.example' }],
};
const MORE_URLS = [
  { type: 'navigate', url: 'https://shop.example/cart' },
  { type: 'waitForResponse', urlContains: 'https://shop.example/api/cart' },
  { type: 'navigate', url: 'https://pay.example.net/checkout' },
  { type: 'navigate', url: 'https://shop.example.net/offers' },
];
const URL_REVIEW = {
  ...REVIEW,
  step: {
    ...REVIEW.step,
    browser: { ...REVIEW.step.browser, actions: [...REVIEW.step.browser.actions, ...MORE_URLS] },
  },
};
const urls = (api: ReturnType<typeof recordingServer>) =>
  created(api)
    .steps[0]?.browser.actions.map((a) => a.url ?? a.urlContains)
    .filter((v) => v !== undefined);

// GET returns what the last PATCH saved, as the server would.
function webAppServer() {
  let envs: (typeof STAGING | typeof QA)[] = [STAGING, QA];
  return recordingServer({
    'GET /api/environments': () => ({ body: { environments: envs } }),
    'POST /api/recordings/rec1/review': () => ({ body: URL_REVIEW }),
    'PATCH /api/environments/e1': (call) => {
      const next = { ...STAGING, ...(call.body as object), updatedAt: '2026-12-30T11:00:00.000Z' };
      envs = [next as typeof STAGING, QA];
      return { body: next };
    },
  });
}

describe('recorder save stage and web apps', () => {
  it('values under the web app the start URL matches are saved by its name', async () => {
    const api = webAppServer();
    const u = await toReview(api);
    await toSave(u);
    await u.selectOptions(within(main()).getByLabelText('Environment'), 'e4');
    expect(within(main()).queryByRole('button', { name: 'Save as web app' })).toBeNull();
    const table = within(main()).getByRole('table', { name: 'How URLs are saved' });
    expect(
      within(table).getByRole('row', {
        name: /Go to https:\/\/shop\.example\/cart \{\{shop\}\}\/cart/,
      }),
    ).toBeInTheDocument();
    expect(
      within(table).getByRole('row', { name: /https:\/\/pay\.example\.net\/checkout As recorded/ }),
    ).toBeInTheDocument();
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(created(api)).toBeDefined());
    expect(urls(api)).toEqual([
      '{{shop}}/',
      '{{shop}}/cart',
      '{{shop}}/api/cart',
      'https://pay.example.net/checkout',
      'https://shop.example.net/offers',
      '/api/session',
    ]);
  });

  it('with no web app for it, the start URL can be saved as one and the values by its name', async () => {
    const api = webAppServer();
    const u = await toReview(api);
    await toSave(u);
    const offer = within(main()).getByRole('group', {
      name: 'Save https://shop.example as web app shop in Staging',
    });
    // The web app offer takes the place of the trusted-host offer for that host.
    expect(within(main()).queryByText(/isn't one of Staging's hosts/)).toBeNull();
    const name = within(offer).getByLabelText('Web app name');
    expect(name).toHaveValue('shop');
    await u.clear(name);
    await u.type(name, 'region');
    expect(
      within(offer).getByText("A variable and a web app can't both be called region."),
    ).toBeInTheDocument();
    expect(within(offer).getByRole('button', { name: 'Save as web app' })).toBeDisabled();
    await u.clear(name);
    await u.type(name, '9shop');
    expect(within(offer).getByRole('button', { name: 'Save as web app' })).toBeDisabled();
    await u.clear(name);
    await u.type(name, 'store');
    await u.click(within(offer).getByRole('button', { name: 'Save as web app' }));
    expect(
      await within(main()).findByText("store is one of Staging's web apps now."),
    ).toBeInTheDocument();
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      webApps: [{ name: 'store', url: 'https://shop.example' }],
      expectedUpdatedAt: STAGING.updatedAt,
    });
    expect(within(main()).queryByText(/isn't one of Staging's hosts/)).toBeNull();
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(created(api)).toBeDefined());
    expect(urls(api)?.slice(0, 3)).toEqual(['{{store}}/', '{{store}}/cart', '{{store}}/api/cart']);
  });

  it('declining keeps the full URLs', async () => {
    const api = webAppServer();
    const u = await toReview(api);
    await toSave(u);
    await u.click(within(main()).getByRole('button', { name: 'Keep full URLs' }));
    expect(within(main()).queryByRole('button', { name: 'Save as web app' })).toBeNull();
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(created(api)).toBeDefined());
    expect(urls(api)?.[0]).toBe('https://shop.example/');
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  it('with no environment there is no offer and nothing is rewritten', async () => {
    const api = webAppServer();
    const u = await toReview(api);
    await toSave(u);
    await u.selectOptions(within(main()).getByLabelText('Environment'), '');
    expect(within(main()).queryByRole('button', { name: 'Save as web app' })).toBeNull();
    expect(
      within(main()).getByText(
        'With no environment, URLs are saved as recorded. Pick one to save them by web app name.',
      ),
    ).toBeInTheDocument();
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(created(api)).toBeDefined());
    expect(urls(api)?.slice(0, 2)).toEqual(['https://shop.example/', 'https://shop.example/cart']);
  });
});
