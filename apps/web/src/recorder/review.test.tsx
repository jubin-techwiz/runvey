import { RecordingReview } from '@runvey/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi } from '@/test/fake-api.ts';
import { FakeEventSource } from '@/test/fake-event-source.ts';
import { STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';
import { bakedDraft, initReview, reviewReducer } from './review/review-state.ts';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const STAMP = '2026-12-30T10:00:00.000Z';
const REC = {
  id: 'rec1',
  startUrl: 'https://shop.example/',
  environmentId: 'e1',
  status: 'recording',
  startedAt: STAMP,
  expiresAt: '2026-12-30T13:00:00.000Z',
  events: [],
};

const REVIEW = {
  step: {
    id: 's1',
    name: 'Browser',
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
        { type: 'navigate', url: 'https://shop.example/' },
        { type: 'fill', selector: '#email', value: 'pat@example.com' },
        { type: 'fill', selector: '#password', value: '{{password}}' },
        { type: 'click', selector: 'role=button[name="Sign in"]' },
        { type: 'fill', selector: '#confirm-email', value: 'pat@example.com' },
      ],
      extracts: [],
    },
  },
  variables: [
    {
      id: 'variable-email',
      label: 'Email: pat@example.com',
      detected: true,
      kind: 'email',
      name: 'email',
      secret: false,
      value: 'pat@example.com',
      actionIndexes: [1, 4],
    },
    {
      id: 'variable-password',
      label: 'Password (kept secret: set it in the environment)',
      detected: true,
      kind: 'password',
      name: 'password',
      secret: true,
      value: null,
      actionIndexes: [2],
    },
  ],
  extracts: [
    {
      id: 'extract-token',
      label: 'Token from /api/session',
      detected: true,
      kind: 'token',
      extract: {
        variable: 'token',
        source: 'response',
        urlContains: '/api/session',
        jsonPath: '$.token',
      },
    },
  ],
  assertions: [
    {
      id: 'assert-url',
      label: 'The URL contains /account',
      detected: true,
      kind: 'url-check',
      action: { type: 'evaluate', expression: "location.href.includes('/account')" },
      insertAfterIndex: 3,
    },
    {
      id: 'assert-api',
      label: 'POST /api/session answers 200',
      detected: true,
      kind: 'api-status',
      action: { type: 'waitForResponse', urlContains: '/api/session' },
      insertAfterIndex: -1,
    },
  ],
  apiCalls: 3,
};

function server(extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: 'e1' } }),
    'POST /api/recordings': () => ({ status: 201, body: REC }),
    'POST /api/recordings/rec1/stop': () => ({ body: { ...REC, status: 'stopped' } }),
    'POST /api/recordings/rec1/review': () => ({ body: REVIEW }),
    'DELETE /api/recordings/rec1': () => ({ body: { ok: true } }),
    'POST /api/workflows': (call) => ({
      status: 201,
      body: {
        id: 'w9',
        description: '',
        tags: [],
        version: 1,
        lastChange: null,
        environmentId: null,
        variables: [],
        steps: [],
        ...(call.body as object),
        createdAt: STAMP,
        updatedAt: STAMP,
      },
    }),
    'POST /api/runs': () => ({ status: 202, body: { runId: 'r9' } }),
    ...extra,
  });
}

type Saved = {
  name: string;
  environmentId: string | null;
  variables: { name: string; value: string }[];
  steps: { browser: { actions: Record<string, unknown>[]; extracts: unknown[] } }[];
};
const created = (api: ReturnType<typeof server>) =>
  api.calls.find((c) => c.method === 'POST' && c.path === '/api/workflows')?.body as Saved;

async function toReview(api: ReturnType<typeof server>) {
  const { router } = await renderApp('/tests/record');
  const u = userEvent.setup();
  await u.type(await within(main()).findByLabelText('Start URL'), 'https://shop.example/');
  await waitFor(() => expect(within(main()).getByLabelText('Environment')).toHaveValue('e1'));
  await u.click(within(main()).getByRole('button', { name: 'Start recording' }));
  await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
  await u.click(within(main()).getByRole('button', { name: 'Stop recording' }));
  await within(main()).findByRole('heading', { name: 'Review the recording' });
  await within(main()).findByLabelText('Workflow name');
  void api;
  return Object.assign(u, { router });
}

const next = (u: ReturnType<typeof userEvent.setup>) =>
  u.click(within(main()).getByRole('button', { name: 'Next' }));
const stage = () =>
  within(within(main()).getByRole('list', { name: 'Review stages' }))
    .getAllByRole('listitem')
    .find((li) => li.getAttribute('aria-current') === 'step')?.textContent;

async function toSave(u: ReturnType<typeof userEvent.setup>) {
  while (stage() !== 'Save') await next(u);
}

describe('recording review', () => {
  it('keeping a variable replaces the typed value everywhere', async () => {
    const api = server();
    const u = await toReview(api);
    expect(within(main()).getByLabelText('Workflow name')).toHaveValue('Recorded on shop.example');
    await next(u);
    expect(stage()).toBe('Variables');
    const email = within(main()).getByRole('checkbox', { name: /Email: pat@example.com/ });
    expect(email).toBeChecked();
    const name = within(main()).getByLabelText('Name for Email: pat@example.com');
    await u.clear(name);
    await u.type(name, 'userEmail');
    await next(u);
    expect(stage()).toBe('Actions');
    const region = within(main()).getByRole('region', { name: 'Actions' });
    await u.click(within(region).getByRole('button', { name: /^2 · Fill/ }));
    expect(within(region).getByLabelText('Value')).toHaveValue('{{userEmail}}');
    await toSave(u);
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(created(api)).toBeDefined());
    const body = created(api);
    expect(body.name).toBe('Recorded on shop.example');
    expect(body.environmentId).toBe('e1');
    expect(body.variables).toEqual([{ name: 'userEmail', value: 'pat@example.com' }]);
    const values = body.steps[0]?.browser.actions.map((a) => a.value);
    expect(values).toEqual([
      undefined,
      '{{userEmail}}',
      '{{password}}',
      undefined,
      undefined,
      '{{userEmail}}',
      undefined,
    ]);
    await waitFor(() => expect(u.router.state.location.pathname).toBe('/tests/w9'));
  });

  it('a password variable stays secret and comes from the environment', async () => {
    const api = server();
    const u = await toReview(api);
    await next(u);
    const password = within(main()).getByRole('checkbox', { name: /Password/ });
    expect(password).toBeChecked();
    expect(password).toBeDisabled();
    expect(within(main()).getByText('Set it in the environment as a secret.')).toBeInTheDocument();
    await toSave(u);
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(created(api)).toBeDefined());
    expect(created(api).variables.map((v) => v.name)).not.toContain('password');
    expect(created(api).steps[0]?.browser.actions[2]).toEqual({
      type: 'fill',
      selector: '#password',
      value: '{{password}}',
    });
  });

  it('accepted assertions land after their action', async () => {
    const api = server();
    const u = await toReview(api);
    while (stage() !== 'Checks') await next(u);
    await u.click(
      within(main()).getByRole('checkbox', { name: /POST \/api\/session answers 200/ }),
    );
    await toSave(u);
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(created(api)).toBeDefined());
    const browser = created(api).steps[0]?.browser;
    expect(browser?.actions.map((a) => a.type)).toEqual([
      'navigate',
      'fill',
      'fill',
      'click',
      'evaluate',
      'fill',
    ]);
    expect(browser?.extracts).toEqual([
      { variable: 'token', source: 'response', urlContains: '/api/session', jsonPath: '$.token' },
    ]);
  });

  it('save and run starts a run on the selected environment', async () => {
    const api = server();
    const u = await toReview(api);
    await toSave(u);
    expect(within(main()).getByRole('button', { name: 'Improve with AI' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await u.click(within(main()).getByRole('button', { name: 'Save & run' }));
    await waitFor(() => expect(u.router.state.location.pathname).toBe('/runs/r9'));
    expect(api.calls.find((c) => c.method === 'POST' && c.path === '/api/runs')?.body).toEqual({
      target: { kind: 'workflow', id: 'w9' },
      environmentId: 'e1',
    });
  });

  it('a review that had to cut the recording says what it cut', async () => {
    const warning = 'This recording made 901 actions; the step keeps the first 500 actions.';
    const api = server({
      'POST /api/recordings/rec1/review': () => ({ body: { ...REVIEW, warnings: [warning] } }),
    });
    await toReview(api);
    const notes = within(main()).getByRole('list', { name: 'Review notes' });
    expect(notes).toHaveTextContent(warning);
  });

  it('discard asks first and deletes the recording', async () => {
    const api = server();
    const u = await toReview(api);
    await u.click(within(main()).getByRole('button', { name: 'Discard' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Discard this recording?');
    await u.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.calls.some((c) => c.method === 'DELETE')).toBe(false);
    await u.click(within(main()).getByRole('button', { name: 'Discard' }));
    await u.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Discard' }),
    );
    await waitFor(() =>
      expect(
        api.calls.some((c) => c.method === 'DELETE' && c.path === '/api/recordings/rec1'),
      ).toBe(true),
    );
    expect(await within(main()).findByLabelText('Start URL')).toBeInTheDocument();
  });
});

describe('review state', () => {
  const review = RecordingReview.parse(REVIEW);
  const start = () => initReview(review, 'https://shop.example/');
  const values = (s: ReturnType<typeof start>) =>
    bakedDraft(s).actions.map((a) => ('value' in a.action ? a.action.value : undefined));

  it('dropping a variable puts the typed value back', () => {
    let s = start();
    expect(values(s)[1]).toBe('{{email}}');
    s = reviewReducer(s, { type: 'variable', id: 'variable-email', kept: false });
    expect(values(s)).toEqual([
      undefined,
      'pat@example.com',
      '{{password}}',
      undefined,
      'pat@example.com',
    ]);
  });

  it('an action edited by hand keeps its new value', () => {
    let s = start();
    const baked = bakedDraft(s);
    const edited = {
      ...baked,
      actions: baked.actions.map((a, i) =>
        i === 4 ? { ...a, action: { ...a.action, value: 'other@example.com' } } : a,
      ),
    } as typeof baked;
    s = reviewReducer(s, { type: 'draft', draft: edited });
    expect(values(s)[4]).toBe('other@example.com');
    s = reviewReducer(s, { type: 'variable', id: 'variable-email', name: 'login' });
    expect(values(s)).toEqual([
      undefined,
      '{{login}}',
      '{{password}}',
      undefined,
      'other@example.com',
    ]);
  });

  it('a variable name that is not valid stops Next', () => {
    let s = reviewReducer(start(), { type: 'next' });
    s = reviewReducer(s, { type: 'variable', id: 'variable-email', name: '1 bad' });
    expect(reviewReducer(s, { type: 'next' }).stage).toBe(s.stage);
  });
});
