import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installFakeApi } from '@/test/fake-api.ts';
import {
  GET_ORDERS,
  LIVE,
  ORDER_ENDPOINTS,
  ORDERS_SOURCE,
  PASTED_SOURCE,
  STAGING,
} from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';
import { TOOLS } from './registry.ts';

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
});
afterEach(() => localStorage.clear());

async function openFromPalette(name: string) {
  fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
  const palette = await screen.findByRole('dialog', { name: 'Search Runvey' });
  const u = userEvent.setup();
  await u.type(within(palette).getByRole('combobox'), name);
  const tools = within(palette).getByRole('group', { name: 'Tools' });
  await u.click(within(tools).getByRole('option', { name }));
  return screen.findByRole('dialog', { name });
}

describe('tools', () => {
  it.each(TOOLS.map((t) => [t.name, t.id]))(
    'each tool opens from ⌘K as a dialog and the URL is /tools/:id: %s',
    async (name, id) => {
      installFakeApi();
      const { router } = await renderApp('/runs');
      await openFromPalette(name);
      expect(router.history.location.pathname).toBe(`/tools/${id}`);
      // The page it was opened on stays underneath (hidden from screen readers by the modal).
      expect(router.state.location.pathname).toBe('/runs');
      expect(
        screen.getByRole('heading', { level: 1, name: 'Runs', hidden: true }),
      ).toBeInTheDocument();
    },
  );

  it('a direct visit renders the page', async () => {
    installFakeApi();
    await renderApp('/tools/base64');
    const main = screen.getByRole('main');
    expect(
      within(main).getByRole('heading', { level: 1, name: 'Base64 Encoder / Decoder' }),
    ).toBeInTheDocument();
    expect(await within(main).findByRole('textbox', { name: 'Text' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closing returns to the previous page', async () => {
    installFakeApi();
    const { router } = await renderApp('/runs');
    await openFromPalette('Base64 Encoder / Decoder');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(router.history.location.pathname).toBe('/runs'));
  });

  it('closes even when the browser ignores going back, as Chromium does after a download', async () => {
    installFakeApi();
    const { router } = await renderApp('/runs');
    await openFromPalette('Base64 Encoder / Decoder');
    const back = router.history.back.bind(router.history);
    let ignored = false;
    router.history.back = () => {
      if (ignored) back();
      ignored = true;
    };
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(router.history.location.pathname).toBe('/runs');
  });

  it("Help opens the tool's own article inside the app", async () => {
    installFakeApi({
      'GET /api/help/articles/base64': () => ({
        body: {
          id: 'base64',
          title: 'Base64 Encoder / Decoder',
          summary: 'Encode and decode Base64.',
          collection: 'tools',
          type: 'reference',
          markdown: 'Encode text.\n',
          sections: [],
          related: [],
        },
      }),
    });
    const { router } = await renderApp('/tools/base64');
    const help = within(screen.getByRole('main')).getByRole('link', { name: 'Help' });
    expect(help).toHaveAttribute('href', '/help/base64');
    await userEvent.setup().click(help);
    await waitFor(() => expect(router.state.location.pathname).toBe('/help/base64'));
  });

  it('Help in the tool dialog opens the article and closes the dialog', async () => {
    installFakeApi();
    const { router } = await renderApp('/runs');
    const dialog = await openFromPalette('Cron Studio');
    await userEvent.setup().click(within(dialog).getByRole('link', { name: 'Help' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/help/cron-studio'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('an unknown tool id is not found', async () => {
    installFakeApi();
    await renderApp('/tools/nope');
    expect(
      within(screen.getByRole('main')).getByRole('heading', { name: 'Page not found' }),
    ).toBeInTheDocument();
  });

  it('Clear empties the tool', async () => {
    installFakeApi();
    await renderApp('/tools/base64');
    const main = screen.getByRole('main');
    const u = userEvent.setup();
    await u.type(await within(main).findByRole('textbox', { name: 'Text' }), 'foo');
    expect(await within(main).findByText('Zm9v')).toBeInTheDocument();
    await u.click(within(main).getByRole('button', { name: 'Clear' }));
    expect(within(main).getByRole('textbox', { name: 'Text' })).toHaveValue('');
  });

  it('Copy as code on an endpoint opens the snippet tool filled', async () => {
    installFakeApi({
      'GET /api/sources': () => ({ body: { sources: [ORDERS_SOURCE, PASTED_SOURCE] } }),
      'GET /api/apis': () => ({ body: { apis: ORDER_ENDPOINTS, total: ORDER_ENDPOINTS.length } }),
      'GET /api/apis/a1': () => ({ body: GET_ORDERS }),
      'GET /api/environments': () => ({ body: { environments: [STAGING, LIVE] } }),
      'GET /api/preferences/environment': () => ({ body: { environmentId: 'e1' } }),
    });
    await renderApp('/apis/s1?endpoint=a1');
    const inspector = await screen.findByRole('complementary', { name: 'Endpoint GET /orders' });
    await userEvent.click(await within(inspector).findByRole('button', { name: 'Copy as code' }));
    const dialog = await screen.findByRole('dialog', { name: 'Code Snippet Generator' });
    expect(within(dialog).getByLabelText('URL')).toHaveValue('https://staging.example.com/orders');
    expect(within(dialog).getByLabelText('Code')).toHaveTextContent(
      "curl 'https://staging.example.com/orders'",
    );
  });
});
