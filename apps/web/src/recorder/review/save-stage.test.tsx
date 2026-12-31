import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { STAGING } from '@/test/fixtures.ts';
import { created, recordingServer, toReview, toSave } from '@/test/recording-fixtures.ts';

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
