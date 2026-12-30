import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FakeHandler, installFakeApi } from '@/test/fake-api.ts';
import { FakeWebSocket } from '@/test/fake-web-socket.ts';
import { STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';
import { runDetail, runStep } from '@/test/run-fixtures.ts';

const main = () => screen.getByRole('main');
const notice = () =>
  within(screen.getByRole('region', { name: 'Notifications' })).findByRole('status');

let shots = 0;
beforeEach(() => {
  shots = 0;
  URL.createObjectURL = vi.fn(() => `blob:shot-${++shots}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => localStorage.clear());

const BROWSER = runStep({
  index: 0,
  stepId: 'b1',
  name: 'Buy as a guest',
  type: 'browser',
  status: 'failed',
  durationMs: 34_420,
  request: null,
  response: null,
  error: 'Action #4 (click) failed: Timeout 30000ms exceeded',
  extracted: { cartId: 'c-19' },
  browser: {
    finalUrl: 'https://shop.example/checkout',
    actions: [
      {
        index: 0,
        type: 'navigate',
        status: 'passed',
        durationMs: 800,
        startedAt: 1,
        screenshot: 1,
      },
      {
        index: 1,
        type: 'click',
        status: 'passed',
        durationMs: 2700,
        startedAt: 2,
        selector: 'role=link[name="Checkout"]',
        usedSelector: '[href="/checkout"]',
        attempts: 2,
        screenshot: 2,
      },
      {
        index: 2,
        type: 'fill',
        status: 'passed',
        durationMs: 120,
        startedAt: 3,
        selector: '#email',
      },
      {
        index: 3,
        type: 'click',
        status: 'failed',
        durationMs: 30_800,
        startedAt: 4,
        selector: 'role=button[name="Pay now"]',
        attempts: 4,
        error: 'Timeout 30000ms exceeded waiting for role=button[name="Pay now"]',
        screenshot: 3,
      },
      { index: 4, type: 'waitForNavigation', status: 'skipped', durationMs: 0, startedAt: 0 },
    ],
    network: [
      {
        url: 'https://shop.example/api/cart',
        method: 'POST',
        status: 201,
        timeMs: 182,
        startedAt: 5,
        resourceType: 'fetch',
        cookies: { sent: ['session'], set: ['cart_id'] },
      },
      { url: 'https://shop.example/api/pay', method: 'POST', timeMs: 30_000, startedAt: 6 },
    ],
    networkDropped: 0,
    console: [{ level: 'error', text: 'Payment form unavailable' }],
    screenshots: [
      { n: 1, name: 'Go to', actionIndex: 0, kind: 'action' },
      { n: 2, name: 'Click', actionIndex: 1, kind: 'action' },
      { n: 3, name: 'Failure', actionIndex: 3, kind: 'failure' },
    ],
  },
});

const failedRun = runDetail(
  {
    id: 'r48',
    counts: { total: 1, passed: 0, failed: 1, skipped: 0 },
    failure: { stepIndex: 0, stepName: 'Buy as a guest', message: BROWSER.error },
  },
  [BROWSER],
);

const STAMP = '2026-12-27T09:00:00.000Z';
const WORKFLOW = {
  id: 'w1',
  name: 'Checkout flow',
  description: '',
  tags: [],
  version: 1,
  lastChange: null,
  environmentId: null,
  variables: [],
  steps: [
    {
      id: 'b1',
      name: 'Buy as a guest',
      type: 'browser',
      enabled: true,
      continueOnFailure: false,
      browser: {
        settings: {
          waitUntil: 'load',
          captureScreenshotOnSuccess: false,
          recordNetwork: true,
          serviceWorkers: 'block',
          continueOnActionFailure: false,
          pacing: 'smart',
          highlightActions: true,
          captureActionScreenshots: false,
        },
        actions: [
          { type: 'navigate', url: 'https://shop.example/cart' },
          {
            type: 'click',
            selector: 'role=link[name="Checkout"]',
            fallbackSelectors: ['[href="/checkout"]', 'text="Checkout"'],
          },
          { type: 'fill', selector: '#email', value: '{{email}}' },
          { type: 'click', selector: 'role=button[name="Pay now"]' },
          { type: 'waitForNavigation' },
        ],
        extracts: [],
      },
    },
  ],
  createdAt: STAMP,
  updatedAt: STAMP,
};

function server(extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING] } }),
    'GET /api/runs/r48': () => ({ body: failedRun }),
    'GET /api/workflows/w1': () => ({ body: WORKFLOW }),
    'GET /api/runs/r48/screenshots/1': () => ({ body: {} }),
    'GET /api/runs/r48/screenshots/2': () => ({ body: {} }),
    'GET /api/runs/r48/screenshots/3': () => ({ body: {} }),
    ...extra,
  });
}

const stepRegion = () => within(main()).getByRole('region', { name: 'Step 1 · Buy as a guest' });

describe('browser steps in run detail', () => {
  it('a failed browser step shows its failing action first', async () => {
    server();
    await renderApp('/runs/r48');
    const table = await within(main()).findByRole('table', { name: 'Actions' });
    const failing = within(table).getByRole('row', { name: /^4 Failed Click/ });
    await waitFor(() => expect(failing).toHaveFocus());
    expect(failing).toHaveTextContent(
      'Timeout 30000ms exceeded waiting for role=button[name="Pay now"]',
    );
    expect(failing).toHaveTextContent('Tried the selectors 4 times');
    expect(within(table).getByRole('row', { name: /^5 Skipped/ })).toBeInTheDocument();
    expect(within(failing).getByRole('button', { name: 'Fix with AI' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    const tabs = within(stepRegion()).getByRole('tablist', { name: 'Browser step result' });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['Actions', 'Screenshots 3', 'Network 2', 'Console 1', 'Extracted 1']);
  });

  it('use this selector promotes the fallback', async () => {
    const api = server({
      'PATCH /api/workflows/w1': (call) => ({
        body: { ...WORKFLOW, ...(call.body as object), updatedAt: '2026-12-27T11:00:00.000Z' },
      }),
    });
    await renderApp('/runs/r48');
    const u = userEvent.setup();
    const table = await within(main()).findByRole('table', { name: 'Actions' });
    const healed = within(table).getByRole('row', { name: /^2 Passed Click/ });
    expect(within(healed).getByText('Fallback used')).toBeInTheDocument();
    await u.click(within(healed).getByRole('button', { name: 'Use this selector' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('[href="/checkout"]');
    await u.click(within(dialog).getByRole('button', { name: 'Use this selector' }));
    expect(await notice()).toHaveTextContent('Saved the selector. Run it again to check.');
    const patch = api.calls.find((c) => c.method === 'PATCH');
    const [first] = WORKFLOW.steps;
    expect(patch?.body).toEqual({
      steps: [
        {
          ...first,
          browser: {
            ...first?.browser,
            actions: [
              { type: 'navigate', url: 'https://shop.example/cart' },
              {
                type: 'click',
                selector: '[href="/checkout"]',
                fallbackSelectors: ['role=link[name="Checkout"]', 'text="Checkout"'],
              },
              { type: 'fill', selector: '#email', value: '{{email}}' },
              { type: 'click', selector: 'role=button[name="Pay now"]' },
              { type: 'waitForNavigation' },
            ],
          },
        },
      ],
      expectedUpdatedAt: STAMP,
    });
  });

  it('screenshots open full size and step with the arrow keys', async () => {
    const api = server();
    await renderApp('/runs/r48');
    const u = userEvent.setup();
    await within(main()).findByRole('table', { name: 'Actions' });
    await u.click(within(stepRegion()).getByRole('tab', { name: /Screenshots/ }));
    const strip = within(stepRegion()).getByRole('list', { name: 'Screenshots' });
    await u.click(
      within(strip).getByRole('button', { name: 'Screenshot 1: after action 1, Go to' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Screenshot 1 of 3')).toBeInTheDocument();
    await waitFor(() =>
      expect(within(dialog).getByRole('img', { name: 'Screenshot 1: Go to' })).toHaveAttribute(
        'src',
        expect.stringMatching(/^blob:/),
      ),
    );
    await u.keyboard('{ArrowRight}');
    expect(within(dialog).getByText('Screenshot 2 of 3')).toBeInTheDocument();
    await u.keyboard('{ArrowRight}{ArrowRight}');
    expect(within(dialog).getByText('Screenshot 3 of 3')).toBeInTheDocument();
    expect(within(dialog).getByRole('img', { name: 'Screenshot 3: Failure' })).toBeInTheDocument();
    await u.keyboard('{ArrowLeft}');
    expect(within(dialog).getByText('Screenshot 2 of 3')).toBeInTheDocument();
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === '/api/runs/r48/screenshots/2')).toBe(true),
    );
  });

  it('network rows show status and duration, with cookie names only', async () => {
    server();
    await renderApp('/runs/r48');
    const u = userEvent.setup();
    await within(main()).findByRole('table', { name: 'Actions' });
    await u.click(within(stepRegion()).getByRole('tab', { name: /Network/ }));
    const table = within(stepRegion()).getByRole('table', { name: 'Network' });
    const [, cart, pay] = within(table).getAllByRole('row');
    expect(cart).toHaveTextContent('POST');
    expect(cart).toHaveTextContent('https://shop.example/api/cart');
    expect(cart).toHaveTextContent('201');
    expect(cart).toHaveTextContent('182 ms');
    expect(cart).toHaveTextContent('Sent: session · Set: cart_id');
    expect(pay).toHaveTextContent('No answer');
    expect(pay).toHaveTextContent('30 s');
  });
});

describe('live view', () => {
  const running = () =>
    runDetail(
      {
        id: 'r48',
        status: 'running',
        finishedAt: null,
        durationMs: null,
        failure: null,
        counts: { total: 1, passed: 0, failed: 0, skipped: 0 },
      },
      [],
    );

  async function openLiveView() {
    server({ 'GET /api/runs/r48': () => ({ body: running() }) });
    await renderApp('/runs/r48');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Show live view' }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    return u;
  }

  it('the live view says when it is waiting and reconnects', async () => {
    await openLiveView();
    const ws = FakeWebSocket.latest();
    expect(ws.url).toMatch(/^ws:\/\/[^/]+\/api\/live\/runs\/r48\?workspace=w-personal$/);
    const view = within(main()).getByRole('region', { name: 'Live view' });
    expect(view).toHaveTextContent('Connecting…');
    act(() => {
      ws.open();
      ws.message({ type: 'waiting' });
    });
    expect(view).toHaveTextContent('Waiting for the browser…');
    act(() => {
      ws.message({ type: 'page', url: 'https://shop.example/cart' });
      ws.frame();
    });
    expect(
      within(view).getByRole('img', { name: 'Live view of https://shop.example/cart' }),
    ).toBeInTheDocument();
    expect(view).not.toHaveTextContent('Waiting for the browser…');

    act(() => ws.serverClose(1006));
    expect(view).toHaveTextContent('Reconnecting in 1 s…');
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2), { timeout: 3000 });
    act(() => FakeWebSocket.latest().serverClose(1006));
    expect(view).toHaveTextContent('Reconnecting in 2 s…');
  });

  it('a live view that is not available says so', async () => {
    await openLiveView();
    act(() => FakeWebSocket.latest().serverClose(4404));
    const view = within(main()).getByRole('region', { name: 'Live view' });
    expect(view).toHaveTextContent("This live view isn't available.");
    expect(view).not.toHaveTextContent('Reconnecting');
  });
});
