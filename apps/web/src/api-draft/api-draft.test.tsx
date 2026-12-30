import { type ApiDraft, ApiDraft as ApiDraftSchema } from '@runvey/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeCall, type FakeHandler, installFakeApi } from '@/test/fake-api.ts';
import { FakeEventSource } from '@/test/fake-event-source.ts';
import { STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';
import { runDetail, runStep, runSummary } from '@/test/run-fixtures.ts';
import {
  type DraftAction,
  type DraftState,
  dependencyWarnings,
  destinationOf,
  draftForServer,
  hostTrustWarnings,
  initDraft,
  isHostTrusted,
  reduceDraft,
  selectedCalls,
} from './draft-state.ts';

afterEach(() => localStorage.clear());

const API = 'https://api.example.com';
const OTHER = 'https://other.example.com';
const call = (over: Record<string, unknown>) => ({
  include: true,
  group: { key: 'a', label: 'A' },
  method: 'GET',
  host: API,
  path: '/',
  queryParams: {},
  headers: {},
  extracts: [],
  assertions: [],
  secretRefs: [],
  dependsOn: [],
  ...over,
});

const DRAFT: ApiDraft = ApiDraftSchema.parse({
  source: 'recording',
  sourceName: 'Recorded on api.example.com',
  hosts: [
    { origin: API, calls: 5, selected: true },
    { origin: OTHER, calls: 1, selected: false, variable: 'baseUrl2' },
  ],
  calls: [
    call({
      id: 'c1',
      group: { key: '1', label: 'Click “Sign in”' },
      name: 'Log in',
      method: 'POST',
      path: '/api/login',
      body: { password: '{{password}}' },
      extracts: [{ variable: 'token', jsonPath: '$.token' }],
      secretRefs: ['password'],
    }),
    call({
      id: 'c2',
      group: { key: '2', label: 'Click “Customers”' },
      name: 'List customers',
      path: '/api/customers',
      headers: { authorization: 'Bearer {{token}}' },
      extracts: [{ variable: 'customerId', jsonPath: '$.customers[0].id' }],
      dependsOn: ['c1'],
    }),
    call({
      id: 'c3',
      group: { key: '3', label: 'Click “New invoice”' },
      name: 'Create invoice',
      method: 'POST',
      path: '/api/invoices',
      headers: { authorization: 'Bearer {{token}}' },
      body: { customerId: '{{customerId}}' },
      extracts: [{ variable: 'invoiceId', jsonPath: '$.id' }],
      dependsOn: ['c1', 'c2'],
    }),
    call({
      id: 'c4',
      group: { key: '3', label: 'Click “New invoice”' },
      name: 'Send invoice',
      method: 'POST',
      path: '/api/invoices/{{invoiceId}}/send',
      headers: { authorization: 'Bearer {{token}}' },
      dependsOn: ['c1', 'c3'],
    }),
    call({
      id: 'c5',
      group: { key: '3', label: 'Click “New invoice”' },
      name: 'Collect',
      method: 'POST',
      path: '/g/collect',
      include: false,
      hiddenReason: 'analytics',
    }),
    call({
      id: 'c6',
      group: { key: '3', label: 'Click “New invoice”' },
      name: 'List config',
      host: OTHER,
      path: '{{baseUrl2}}/config.json',
      include: false,
      hiddenReason: 'other-host',
    }),
    call({
      id: 'c7',
      group: { key: '3', label: 'Click “New invoice”' },
      name: 'List reports',
      path: '/api/reports',
      include: false,
      note: 'Returned 500 when it was recorded.',
      recordedStatus: 500,
    }),
  ],
  variables: [{ name: 'password', value: '', secret: true }],
  warnings: [],
});

// ---- the dialog, opened from a recording's review

const main = () => screen.getByRole('main');
const STAMP = '2026-12-30T10:00:00.000Z';
const REC = {
  id: 'rec1',
  startUrl: 'https://api.example.com/',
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
    browser: { actions: [{ type: 'navigate', url: 'https://api.example.com/' }] },
  },
  variables: [],
  extracts: [],
  assertions: [],
  apiCalls: 4,
};
const passedStep = (name: string) => ({
  index: 0,
  stepId: null,
  name,
  type: 'api',
  status: 'passed',
  disabled: false,
  durationMs: 40,
  request: null,
  response: null,
  assertions: [],
  extracted: {},
  warnings: [],
  error: null,
  curl: null,
  poll: null,
  children: [],
});

function server(extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: 'e1' } }),
    'POST /api/recordings': () => ({ status: 201, body: REC }),
    'POST /api/recordings/rec1/stop': () => ({ body: { ...REC, status: 'stopped' } }),
    'POST /api/recordings/rec1/review': () => ({ body: REVIEW }),
    'POST /api/recordings/rec1/api-draft': () => ({ body: DRAFT }),
    'POST /api/api-drafts/preview-run': (c: FakeCall) => {
      const body = c.body as { confirmedMutating?: boolean; draft: ApiDraft };
      return {
        body: {
          results: body.draft.calls
            .filter((x) => x.include)
            .map((x) =>
              x.method === 'GET' || body.confirmedMutating
                ? { callId: x.id, state: 'passed', step: passedStep(x.name) }
                : {
                    callId: x.id,
                    state: 'not-run',
                    reason: 'Changes data: sent only when you confirm.',
                  },
            ),
          missingSecrets: [],
        },
      };
    },
    'POST /api/api-drafts/create': (c: FakeCall) => ({
      status: 201,
      body: {
        id: 'w7',
        name: (c.body as { name: string }).name,
        description: '',
        tags: [],
        version: 1,
        lastChange: null,
        environmentId: null,
        variables: [],
        steps: [],
        createdAt: STAMP,
        updatedAt: STAMP,
      },
    }),
    ...extra,
  });
}

async function openDraft() {
  const { router } = await renderApp('/tests/record');
  const u = userEvent.setup();
  await u.type(await within(main()).findByLabelText('Start URL'), 'https://api.example.com/');
  await waitFor(() => expect(within(main()).getByLabelText('Environment')).toHaveValue('e1'));
  await u.click(within(main()).getByRole('button', { name: 'Start recording' }));
  await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
  await u.click(within(main()).getByRole('button', { name: 'Stop recording' }));
  await within(main()).findByLabelText('Workflow name');
  const stages = within(main()).getByRole('list', { name: 'Review stages' });
  while (
    within(stages)
      .getAllByRole('listitem')
      .find((li) => li.getAttribute('aria-current') === 'step')?.textContent !== 'Save'
  )
    await u.click(within(main()).getByRole('button', { name: 'Next' }));
  await u.click(within(main()).getByRole('button', { name: 'API workflow from this flow' }));
  const dialog = await screen.findByRole('dialog', { name: 'API workflow from a browser flow' });
  await within(dialog).findByRole('list', { name: 'API calls' });
  return { u, dialog, router };
}

const groups = (dialog: HTMLElement) =>
  within(within(dialog).getByRole('list', { name: 'API calls' }))
    .getAllByRole('group')
    .map((g) => ({
      label: g.getAttribute('aria-label'),
      calls: within(g)
        .getAllByRole('listitem')
        .map((li) => li.dataset.call),
    }));

describe('API workflow from a browser flow', () => {
  it('a draft from a recording lists calls by action', async () => {
    server();
    const { dialog } = await openDraft();
    expect(groups(dialog)).toEqual([
      { label: 'Click “Sign in”', calls: ['Log in'] },
      { label: 'Click “Customers”', calls: ['List customers'] },
      {
        label: 'Click “New invoice”',
        calls: ['Create invoice', 'Send invoice', 'Collect', 'List config', 'List reports'],
      },
    ]);
    expect(within(dialog).getByRole('checkbox', { name: 'Include Log in' })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Include Collect' })).not.toBeChecked();
    expect(within(dialog).getByText('Hidden: analytics')).toBeInTheDocument();
    expect(within(dialog).getByText('Hidden: another host')).toBeInTheDocument();
    expect(within(dialog).getByText('Returned 500 when it was recorded.')).toBeInTheDocument();
    expect(
      within(dialog).getByRole('checkbox', { name: `Keep calls to ${OTHER}` }),
    ).not.toBeChecked();
  });

  it('excluding a call that others depend on warns', async () => {
    server();
    const { u, dialog } = await openDraft();
    expect(within(dialog).queryByRole('alert')).toBeNull();
    await u.click(within(dialog).getByRole('checkbox', { name: 'Include Log in' }));
    const warnings = within(dialog).getByRole('list', { name: 'Draft warnings' });
    const items = within(warnings).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    for (const item of items) {
      expect(item).toHaveTextContent('{{token}}');
      expect(item).toHaveTextContent('Log in');
    }
    expect(within(dialog).getByLabelText('Value for {{token}} (preview only)')).toBeInTheDocument();
  });

  it('preview runs GET only until confirmed', async () => {
    const api = server();
    const { u, dialog } = await openDraft();
    await u.type(within(dialog).getByLabelText('Value for {{password}} (preview only)'), 'hunter2');
    await u.click(within(dialog).getByRole('button', { name: 'Preview run' }));
    const previews = () => api.calls.filter((c) => c.path === '/api/api-drafts/preview-run');
    await waitFor(() => expect(previews()).toHaveLength(1));
    expect(previews()[0]?.body).toMatchObject({
      environmentId: 'e1',
      values: { password: 'hunter2' },
    });
    expect(previews()[0]?.body).not.toHaveProperty('confirmedMutating');
    const login = await within(dialog).findByRole('listitem', { name: /Log in/ });
    expect(login).toHaveTextContent('Not sent: changes data');
    expect(within(dialog).getByRole('listitem', { name: /List customers/ })).toHaveTextContent(
      'Passed',
    );
    await u.click(within(dialog).getByRole('button', { name: 'Run every call' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(confirm).toHaveTextContent('3 calls change data');
    await u.click(within(confirm).getByRole('button', { name: 'Send every call' }));
    await waitFor(() => expect(previews()).toHaveLength(2));
    expect(previews()[1]?.body).toMatchObject({ confirmedMutating: true });
    await waitFor(() =>
      expect(within(dialog).getByRole('listitem', { name: /Log in/ })).toHaveTextContent('Passed'),
    );
  });

  it('secret values typed for a preview are never sent to create', async () => {
    const api = server();
    const { u, dialog } = await openDraft();
    await u.type(within(dialog).getByLabelText('Value for {{password}} (preview only)'), 'hunter2');
    await u.click(within(dialog).getByRole('button', { name: 'Create workflow' }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === '/api/api-drafts/create')).toBe(true),
    );
    const sent = api.calls.find((c) => c.path === '/api/api-drafts/create');
    expect(JSON.stringify(sent?.body)).not.toContain('hunter2');
    expect((sent?.body as { draft: ApiDraft } | undefined)?.draft.variables).toContainEqual({
      name: 'password',
      value: '',
      secret: true,
    });
  });

  it('create opens the new workflow', async () => {
    const api = server();
    const { u, dialog, router } = await openDraft();
    const name = within(dialog).getByLabelText('Workflow name');
    expect(name).toHaveValue('API calls from Recorded on api.example.com');
    await u.clear(name);
    await u.type(name, 'Invoice API');
    await u.click(within(dialog).getByRole('checkbox', { name: 'Include Send invoice' }));
    await u.click(within(dialog).getByRole('button', { name: 'Create workflow' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/tests/w7'));
    const sent = api.calls.find((c) => c.path === '/api/api-drafts/create')?.body as {
      name: string;
      draft: ApiDraft;
    };
    expect(sent.name).toBe('Invoice API');
    expect(sent.draft.calls.filter((c) => c.include).map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
  });
});

// ---- draft-state (ported from the Stitch characterization test)

// A run of a workflow whose second step drives the browser.
const BROWSER_STEP = runStep({
  index: 1,
  stepId: 'b1',
  name: 'Sign in',
  type: 'browser',
  request: null,
  response: null,
  browser: {
    finalUrl: 'https://api.example.com/home',
    actions: [],
    network: [{ url: `${API}/v1/session`, method: 'POST', status: 200, timeMs: 80, startedAt: 1 }],
    networkDropped: 0,
    console: [],
    screenshots: [],
  },
});
const BROWSER_RUN = runDetail(
  {
    id: 'r9',
    status: 'passed',
    counts: { total: 2, passed: 2, failed: 0, skipped: 0 },
    failure: null,
  },
  [runStep({ index: 0, stepId: 'a1', name: 'Open the app' }), BROWSER_STEP],
);
const FLOW = {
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
      name: 'Sign in',
      type: 'browser',
      enabled: true,
      continueOnFailure: false,
      browser: { actions: [{ type: 'navigate', url: 'https://api.example.com/' }] },
    },
  ],
  createdAt: STAMP,
  updatedAt: STAMP,
};
const FLOW_SUMMARY = {
  id: 'w1',
  kind: 'workflow',
  name: 'Checkout flow',
  tags: [],
  detail: '1 step',
  apiId: null,
  lastRun: null,
  updatedAt: STAMP,
};
const runServer = () =>
  server({
    'GET /api/runs/r9': () => ({ body: BROWSER_RUN }),
    'GET /api/workflows/w1': () => ({ body: FLOW }),
    'GET /api/tests': () => ({ body: { tests: [FLOW_SUMMARY], total: 1 } }),
    'GET /api/runs': () => ({ body: { runs: [runSummary({ id: 'r9' })], total: 1 } }),
    'POST /api/api-drafts/from-run': () => ({ body: { ...DRAFT, source: 'latest-run' } }),
    'POST /api/api-drafts/capture-run': () => ({ body: { ...DRAFT, source: 'capture' } }),
  });

async function pickFlow() {
  await renderApp('/tests');
  const u = userEvent.setup();
  await u.click(await within(main()).findByRole('button', { name: 'New test' }));
  await u.click(await screen.findByRole('menuitem', { name: /^From a browser flow/ }));
  const picker = await screen.findByRole('dialog', { name: 'API workflow from a browser flow' });
  await u.selectOptions(await within(picker).findByLabelText('Workflow'), 'w1');
  return { u, picker };
}

describe('starting a draft from a run', () => {
  it('a browser step in a run makes a draft from that step', async () => {
    const api = runServer();
    await renderApp('/runs/r9');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: /2 · Sign in/ }));
    await u.click(
      await within(main()).findByRole('button', { name: 'API workflow from this step' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'API workflow from a browser flow' });
    await within(dialog).findByRole('list', { name: 'API calls' });
    expect(api.calls.find((c) => c.path.endsWith('/from-run'))?.body).toEqual({
      runId: 'r9',
      stepIndex: 1,
    });
  });

  it('New test from a browser flow uses the latest run of the workflow picked', async () => {
    const api = runServer();
    const { u, picker } = await pickFlow();
    await u.click(within(picker).getByRole('button', { name: 'Use its latest run' }));
    await within(
      await screen.findByRole('dialog', { name: 'API workflow from a browser flow' }),
    ).findByRole('list', { name: 'API calls' });
    expect(api.calls.find((c) => c.path.endsWith('/from-run'))?.body).toEqual({
      runId: 'r9',
      stepIndex: 1,
    });
    expect(api.calls.some((c) => c.path.endsWith('/capture-run'))).toBe(false);
  });

  it('capturing runs the workflow only after confirming', async () => {
    const api = runServer();
    const { u, picker } = await pickFlow();
    await u.click(within(picker).getByRole('button', { name: 'Run it once to capture' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(confirm).toHaveTextContent('Checkout flow');
    expect(confirm).toHaveTextContent('Staging');
    expect(api.calls.some((c) => c.path.endsWith('/capture-run'))).toBe(false);
    await u.click(within(confirm).getByRole('button', { name: 'Run and capture' }));
    await within(
      await screen.findByRole('dialog', { name: 'API workflow from a browser flow' }),
    ).findByRole('list', { name: 'API calls' });
    expect(api.calls.find((c) => c.path.endsWith('/capture-run'))?.body).toEqual({
      workflowId: 'w1',
      environmentId: 'e1',
      confirmedRun: true,
    });
  });
});

describe('draft state', () => {
  const ids = (s: DraftState) => s.calls.map((c) => c.id).join();
  const sel = (s: DraftState) =>
    selectedCalls(s)
      .map((c) => c.id)
      .join();
  const run = (s: DraftState, ...actions: DraftAction[]) => actions.reduce(reduceDraft, s);
  const s0 = initDraft(DRAFT);

  it('starts with every call, only the selected host, clean and without warnings', () => {
    expect(ids(s0)).toBe('c1,c2,c3,c4,c5,c6,c7');
    expect(s0.hostsSelected).toEqual([API]);
    expect(s0.dirty).toBe(false);
    expect(dependencyWarnings(s0)).toEqual([]);
    expect(sel(s0)).toBe('c1,c2,c3,c4');
  });

  it('moving a call before its provider warns on it, naming each value and its call', () => {
    const moved = reduceDraft(s0, { type: 'move', id: 'c4', to: 0 });
    expect(ids(moved)).toBe('c4,c1,c2,c3,c5,c6,c7');
    expect(moved.dirty).toBe(true);
    const w = dependencyWarnings(moved);
    expect(w).toHaveLength(1);
    expect(w[0]?.code).toBe('missing-provider');
    expect(w[0]?.callIds).toEqual(['c4']);
    for (const part of ['invoiceId', 'Create invoice', 'token'])
      expect(w[0]?.message).toContain(part);
    const fixed = run(s0, { type: 'move', id: 'c2', to: 1 }, { type: 'move', id: 'c1', to: 0 });
    expect(dependencyWarnings(fixed)).toEqual([]);
    expect(ids(reduceDraft(s0, { type: 'move', id: 'c1', to: 99 })).endsWith('c1')).toBe(true);
  });

  it('removing or unticking a provider warns every call that uses its value, and asks for it', () => {
    const noLogin = reduceDraft(s0, { type: 'remove', id: 'c1' });
    expect(ids(noLogin)).toBe('c2,c3,c4,c5,c6,c7');
    const w = dependencyWarnings(noLogin);
    expect(w).toHaveLength(3);
    expect(w.every((x) => x.message.includes('token') && x.message.includes('Log in'))).toBe(true);
    expect(noLogin.calls[0]?.headers.authorization).toBe('Bearer {{token}}');
    const vars = draftForServer(noLogin).variables;
    expect(vars).toContainEqual({ name: 'token', value: '', secret: true });
    // the password was only for the sign-in call
    expect(vars.some((v) => v.name === 'password')).toBe(false);

    const unticked = reduceDraft(s0, { type: 'toggle', id: 'c1' });
    expect(unticked.calls[0]?.include).toBe(false);
    expect(sel(unticked)).toBe('c2,c3,c4');
    expect(dependencyWarnings(unticked)).toHaveLength(3);
    const back = reduceDraft(unticked, { type: 'toggle', id: 'c1' });
    expect(dependencyWarnings(back)).toEqual([]);
    expect(draftForServer(back).variables.some((v) => v.name === 'token')).toBe(false);
  });

  it('edits change fields but never the id, and can clear a warning or cause one', () => {
    const edited = reduceDraft(s0, {
      type: 'edit',
      id: 'c2',
      patch: { name: 'Customers', path: '/api/v2/customers', id: 'hacked' } as never,
    });
    expect(edited.calls[1]).toMatchObject({
      id: 'c2',
      name: 'Customers',
      path: '/api/v2/customers',
    });
    expect(edited.dirty).toBe(true);
    const noHeader = run(
      s0,
      { type: 'edit', id: 'c2', patch: { headers: {} } },
      { type: 'remove', id: 'c1' },
    );
    expect(dependencyWarnings(noHeader).filter((w) => w.callIds?.includes('c2'))).toEqual([]);
    const noExtract = reduceDraft(s0, { type: 'edit', id: 'c1', patch: { extracts: [] } });
    expect(dependencyWarnings(noExtract)).toHaveLength(3);
  });

  it('restoring and showing hosts', () => {
    const restored = reduceDraft(s0, { type: 'restore', id: 'c5' });
    expect(restored.calls[4]).toMatchObject({ include: true });
    expect(restored.calls[4]?.hiddenReason).toBeUndefined();
    const other = reduceDraft(s0, { type: 'restore', id: 'c6' });
    expect(other.hostsSelected).toContain(OTHER);
    expect(draftForServer(other).variables).toContainEqual({
      name: 'baseUrl2',
      value: OTHER,
      secret: false,
    });
    const shown = reduceDraft(s0, { type: 'selectHost', origin: OTHER, selected: true });
    expect(shown.calls[5]?.include).toBe(true);
    const hidden = reduceDraft(shown, { type: 'selectHost', origin: OTHER, selected: false });
    expect(hidden.calls[5]).toMatchObject({ include: false, hiddenReason: 'other-host' });
    expect(draftForServer(hidden).variables.some((v) => v.name === 'baseUrl2')).toBe(false);
    // a call that failed when recorded stays unselected until ticked
    expect(
      reduceDraft(s0, { type: 'selectHost', origin: API, selected: true }).calls[6]?.include,
    ).toBe(false);
    expect(reduceDraft(s0, { type: 'toggle', id: 'c7' }).calls[6]?.include).toBe(true);
  });

  it('reset returns the initial state; the reducer never mutates; unknown ids do nothing', () => {
    const before = JSON.stringify(s0);
    const messy = run(
      s0,
      { type: 'move', id: 'c4', to: 0 },
      { type: 'remove', id: 'c2' },
      { type: 'edit', id: 'c3', patch: { name: 'x' } },
      { type: 'toggle', id: 'c1' },
    );
    expect(JSON.stringify(reduceDraft(messy, { type: 'reset' }))).toBe(
      JSON.stringify(initDraft(DRAFT)),
    );
    expect(JSON.stringify(s0)).toBe(before);
    expect(DRAFT.calls).toHaveLength(7);
    for (const type of ['toggle', 'remove', 'restore'] as const)
      expect(ids(reduceDraft(s0, { type, id: 'zzz' }))).toBe(ids(s0));
    expect(ids(reduceDraft(s0, { type: 'move', id: 'zzz', to: 0 }))).toBe(ids(s0));
  });

  it("hosts the environment wouldn't send secrets to are named", () => {
    const env = (trustedHosts: string[] = []) => ({ name: 'Staging', baseUrl: API, trustedHosts });
    expect(isHostTrusted(API, env())).toBe(true);
    expect(isHostTrusted(`${API}:443`, env())).toBe(true);
    expect(isHostTrusted(OTHER, env())).toBe(false);
    expect(isHostTrusted('http://api.example.com:8080', env())).toBe(false);
    expect(isHostTrusted(OTHER, env(['other.example.com']))).toBe(true);
    expect(isHostTrusted('https://x.other.example.com', env(['*.other.example.com']))).toBe(true);
    expect(isHostTrusted(OTHER, env(['other.example.com:9999']))).toBe(false);
    const shown = reduceDraft(s0, { type: 'selectHost', origin: OTHER, selected: true });
    const w = hostTrustWarnings(shown, env());
    expect(w).toHaveLength(1);
    expect(w[0]?.code).toBe('host-not-trusted');
    expect(w[0]?.message).toContain(OTHER);
    expect(w[0]?.message).toMatch(/Trusted hosts/);
    expect(hostTrustWarnings(shown, env([OTHER]))).toEqual([]);
    expect(hostTrustWarnings(s0, env())).toEqual([]);
    expect(hostTrustWarnings(shown, null)).toEqual([]);
    const c1 = shown.calls[0];
    const c6 = shown.calls[5];
    if (!c1 || !c6) throw new Error('calls');
    expect(destinationOf(c1, shown.original.hosts, env())).toBe(`Staging (${API})`);
    expect(destinationOf(c6, shown.original.hosts, env())).toBe(OTHER);
  });
});
