import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi } from '@/test/fake-api.ts';
import { FakeEventSource } from '@/test/fake-event-source.ts';
import { FakeWebSocket } from '@/test/fake-web-socket.ts';
import { STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const REC = {
  id: 'rec1',
  startUrl: 'https://shop.example/',
  environmentId: 'e1',
  status: 'recording',
  startedAt: '2026-12-30T10:00:00.000Z',
  expiresAt: '2026-12-30T13:00:00.000Z',
  events: [],
};
const event = (seq: number, over: Record<string, unknown>) => ({
  seq,
  type: 'click',
  url: 'https://shop.example/',
  at: 1_000 + seq,
  removed: false,
  screenshot: false,
  ...over,
});
const NAVIGATE = event(0, { type: 'navigate', url: 'https://shop.example/' });
const ADD = event(1, {
  selector: 'role=button[name="Add to cart"]',
  fallbackSelectors: ['#add'],
});

function server(extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: 'e1' } }),
    'POST /api/recordings': () => ({ status: 201, body: REC }),
    'POST /api/recordings/rec1/stop': () => ({
      body: { ...REC, status: 'stopped', events: [NAVIGATE, ADD] },
    }),
    'DELETE /api/recordings/rec1/events/1': () => ({ body: { ok: true } }),
    'DELETE /api/recordings/rec1': () => ({ body: { ok: true } }),
    ...extra,
  });
}

async function startRecording(api: ReturnType<typeof server>) {
  const { router } = await renderApp('/tests/record');
  const u = userEvent.setup();
  await u.type(await within(main()).findByLabelText('Start URL'), 'https://shop.example/');
  await waitFor(() => expect(within(main()).getByLabelText('Environment')).toHaveValue('e1'));
  await u.click(within(main()).getByRole('button', { name: 'Start recording' }));
  await within(main()).findByRole('list', { name: 'Recorded actions' });
  await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
  expect(api.calls.find((c) => c.method === 'POST' && c.path === '/api/recordings')?.body).toEqual({
    startUrl: 'https://shop.example/',
    environmentId: 'e1',
  });
  return Object.assign(u, { router });
}

const items = () =>
  within(within(main()).getByRole('list', { name: 'Recorded actions' })).queryAllByRole('listitem');

describe('recorder', () => {
  it('start a recording and see actions arrive', async () => {
    const api = server();
    const u = await startRecording(api);
    expect(FakeEventSource.latest().url).toBe('/api/workspaces/w-personal/recordings/rec1/stream');
    expect(
      within(main()).getByText('Whatever you type is captured. Record with a test account.'),
    ).toBeInTheDocument();
    expect(within(main()).getByText('0 actions')).toBeInTheDocument();
    act(() => {
      FakeEventSource.latest().emit({ type: 'event-added', event: NAVIGATE });
      FakeEventSource.latest().emit({ type: 'event-added', event: ADD });
    });
    expect(items().map((li) => li.dataset.action)).toEqual([
      'Go to https://shop.example/',
      'Click role=button[name="Add to cart"]',
    ]);
    expect(within(main()).getByText('2 actions')).toBeInTheDocument();
    await u.click(within(main()).getByRole('button', { name: 'Stop recording' }));
    expect(
      await within(main()).findByRole('heading', { name: 'Review the recording' }),
    ).toBeInTheDocument();
    expect(
      api.calls.some((c) => c.method === 'POST' && c.path === '/api/recordings/rec1/stop'),
    ).toBe(true);
  });

  it('remove a captured action', async () => {
    const api = server();
    const u = await startRecording(api);
    act(() => {
      FakeEventSource.latest().emit({ type: 'event-added', event: NAVIGATE });
      FakeEventSource.latest().emit({ type: 'event-added', event: ADD });
    });
    const second = items()[1] as HTMLElement;
    await u.click(within(second).getByRole('button', { name: 'Remove this action' }));
    await waitFor(() =>
      expect(
        api.calls.some((c) => c.method === 'DELETE' && c.path === '/api/recordings/rec1/events/1'),
      ).toBe(true),
    );
    expect(items()).toHaveLength(1);
    expect(within(main()).getByText('1 action')).toBeInTheDocument();
    // the server's own update agrees, and doesn't bring it back
    act(() =>
      FakeEventSource.latest().emit({ type: 'event-updated', event: { ...ADD, removed: true } }),
    );
    expect(items()).toHaveLength(1);
  });

  it('a password shows as dots', async () => {
    const u = await startRecording(server());
    void u;
    act(() =>
      FakeEventSource.latest().emit({
        type: 'event-added',
        event: event(2, {
          type: 'fill',
          selector: 'role=textbox[name="Password"]',
          value: '••••••',
        }),
      }),
    );
    const [row] = items();
    expect(row).toHaveTextContent('Fill');
    expect(row).toHaveTextContent('••••••');
  });

  it('a refused start URL says why', async () => {
    const api = server({
      'POST /api/recordings': () => ({
        status: 400,
        body: {
          error: {
            code: 'BLOCKED_DESTINATION',
            message: '169.254.169.254 is a cloud metadata address, which Runvey never connects to.',
          },
        },
      }),
    });
    await renderApp('/tests/record');
    const u = userEvent.setup();
    await u.type(await within(main()).findByLabelText('Start URL'), 'http://169.254.169.254/');
    await u.click(within(main()).getByRole('button', { name: 'Start recording' }));
    expect(await within(main()).findByRole('alert')).toHaveTextContent(
      '169.254.169.254 is a cloud metadata address, which Runvey never connects to.',
    );
    expect(within(main()).getByRole('button', { name: 'Start recording' })).toBeEnabled();
    expect(FakeEventSource.instances).toHaveLength(0);
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('leaving while recording asks first', async () => {
    const api = server();
    const u = await startRecording(api);
    await u.click(screen.getByRole('link', { name: 'Runs' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Leave and discard the recording?');
    await u.click(within(dialog).getByRole('button', { name: 'Keep recording' }));
    expect(within(main()).getByRole('list', { name: 'Recorded actions' })).toBeInTheDocument();
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false);

    await u.click(screen.getByRole('link', { name: 'Runs' }));
    await u.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Leave and discard',
      }),
    );
    await waitFor(() =>
      expect(
        api.calls.some((c) => c.method === 'DELETE' && c.path === '/api/recordings/rec1'),
      ).toBe(true),
    );
    await waitFor(() => expect(u.router.state.location.pathname).toBe('/runs'));
  });

  it('the live view takes keyboard focus and has a name', async () => {
    const u = await startRecording(server());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws = FakeWebSocket.latest();
    expect(ws.url).toMatch(/\/api\/live\/recordings\/rec1\?workspace=w-personal$/);
    act(() => {
      ws.open();
      ws.message({ type: 'page', url: 'https://shop.example/' });
    });
    const canvas = within(main()).getByRole('img', { name: 'Live view of https://shop.example/' });
    expect(canvas).toHaveAttribute('tabindex', '0');
    act(() => canvas.focus());
    expect(canvas).toHaveFocus();
    await u.keyboard('a{Enter}');
    expect(ws.sent).toEqual([
      { type: 'text', text: 'a' },
      { type: 'key', action: 'down', key: 'Enter', code: 'Enter' },
      { type: 'key', action: 'up', key: 'Enter', code: 'Enter' },
    ]);
  });

  it('scroll ticks within a frame go to the page as one scroll of their total', async () => {
    await startRecording(server());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws = FakeWebSocket.latest();
    act(() => {
      ws.open();
      ws.message({ type: 'page', url: 'https://shop.example/' });
    });
    const canvas = within(main()).getByRole('img', { name: 'Live view of https://shop.example/' });
    for (let i = 0; i < 3; i++) {
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaX: 1, deltaY: 10, cancelable: true }));
    }
    await waitFor(() => expect(ws.sent).not.toHaveLength(0));
    expect(ws.sent).toEqual([
      { type: 'mouse', action: 'wheel', x: 0, y: 0, deltaX: 3, deltaY: 30 },
    ]);
  });
});
