import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FakeHandler, installFakeApi } from '@/test/fake-api.ts';
import { preferTeamWorkspace, STAGING, TEAM_WORKSPACE } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';
import { runDetail, runStep } from '@/test/run-fixtures.ts';

const main = () => screen.getByRole('main');
const STAMP = '2026-12-27T09:00:00.000Z';
const OK_STATUS = {
  available: true,
  reason: 'ok',
  provider: { label: 'Claude', model: 'claude-opus-5-5' },
};

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:shot');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => localStorage.clear());

const actionReply = (feature: string, proposal: unknown, over: Record<string, unknown> = {}) => ({
  body: {
    resultId: 'ar1',
    feature,
    proposal,
    warnings: [],
    usage: { inputTokens: 3410, outputTokens: 280 },
    cached: false,
    model: 'claude-opus-5-5',
    createdAt: STAMP,
    ...over,
  },
});

// --- An API test case whose total assertion failed ---

const TOTAL = { type: 'jsonpath', jsonPath: '$.total', op: 'equals', expected: '42.00' };
const TEST_CASE = {
  id: 't1',
  name: 'Get order total',
  description: '',
  tags: [],
  apiId: null,
  environmentId: null,
  request: {
    method: 'GET',
    url: 'https://staging.example.com/orders/8812',
    headers: {},
    query: {},
    pathParams: {},
  },
  assertions: [TOTAL, { type: 'status', op: 'equals', expected: 200 }],
  createdAt: STAMP,
  updatedAt: STAMP,
};
const apiRun = runDetail(
  {
    id: 'r48',
    kind: 'test-case',
    refId: 't1',
    refName: 'Get order total',
    counts: { total: 1, passed: 0, failed: 1, skipped: 0 },
    failure: { stepIndex: 0, stepName: 'Get order total', message: '$.total equals failed' },
  },
  [
    runStep({
      name: 'Get order total',
      stepId: null,
      status: 'failed',
      assertions: [{ name: '$.total equals', passed: false, expected: '"42.00"', actual: '42' }],
    }),
  ],
);
const EXPLAIN = {
  summary: 'The API returns the total as the number **42**; the assertion expects text.',
  category: 'test',
  evidence: ['Response body: "total": 42', 'Run #181 on QA sent "42.00"'],
  fixes: [
    {
      description: 'Compare the total as the number 42.',
      change: {
        kind: 'assertion',
        stepId: null,
        assertion: { type: 'jsonpath', jsonPath: '$.total', op: 'equals', expected: '42' },
        replaceIndex: 0,
      },
    },
    { description: 'Ask the Orders team whether the type change is intended.' },
  ],
};

function apiServer(extra: Record<string, FakeHandler> = {}) {
  preferTeamWorkspace();
  return installFakeApi({
    'GET /api/workspaces': () => ({ body: { workspaces: [TEAM_WORKSPACE] } }),
    'GET /api/environments': () => ({ body: { environments: [STAGING] } }),
    'GET /api/ai/status': () => ({ body: OK_STATUS }),
    'GET /api/runs/r48': () => ({ body: apiRun }),
    'GET /api/test-cases/t1': () => ({ body: TEST_CASE }),
    'POST /api/ai/actions/explain-failure': () => actionReply('explain-failure', EXPLAIN),
    ...extra,
  });
}

// --- A workflow whose browser click failed ---

const BROWSER = runStep({
  index: 0,
  stepId: 'b1',
  name: 'Buy as a guest',
  type: 'browser',
  status: 'failed',
  request: null,
  response: null,
  error: 'Action #2 (click) failed',
  browser: {
    finalUrl: 'https://shop.example/checkout',
    actions: [
      { index: 0, type: 'navigate', status: 'passed', durationMs: 800, startedAt: 1 },
      {
        index: 1,
        type: 'click',
        status: 'failed',
        durationMs: 30_800,
        startedAt: 2,
        selector: '#buy-now',
        error: 'Timeout 30000ms exceeded waiting for #buy-now',
      },
    ],
    network: [],
    networkDropped: 0,
    console: [],
    screenshots: [],
  },
});
const browserRun = runDetail(
  {
    id: 'r50',
    runNumber: 50,
    counts: { total: 1, passed: 0, failed: 1, skipped: 0 },
    failure: { stepIndex: 0, stepName: 'Buy as a guest', message: BROWSER.error },
  },
  [BROWSER],
);
const SETTINGS = {
  waitUntil: 'load',
  captureScreenshotOnSuccess: false,
  recordNetwork: true,
  serviceWorkers: 'block',
  continueOnActionFailure: false,
  pacing: 'smart',
  highlightActions: true,
  captureActionScreenshots: false,
};
const WORKFLOW = {
  id: 'w1',
  name: 'Checkout flow',
  description: '',
  tags: [],
  version: 6,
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
        settings: SETTINGS,
        actions: [
          { type: 'navigate', url: 'https://shop.example/cart' },
          { type: 'click', selector: '#buy-now' },
        ],
        extracts: [],
      },
    },
  ],
  createdAt: STAMP,
  updatedAt: STAMP,
};
const CANDIDATES = {
  candidates: [
    { selector: 'role=button[name="Buy now"]', reason: "The button's role and visible name." },
    { selector: '[data-test="buy"]', reason: 'A test attribute on the same button.' },
  ],
};

function browserServer(extra: Record<string, FakeHandler> = {}, role = 'owner') {
  preferTeamWorkspace();
  return installFakeApi({
    'GET /api/workspaces': () => ({ body: { workspaces: [{ ...TEAM_WORKSPACE, role }] } }),
    'GET /api/environments': () => ({ body: { environments: [STAGING] } }),
    'GET /api/ai/status': () => ({ body: OK_STATUS }),
    'GET /api/runs/r50': () => ({ body: browserRun }),
    'GET /api/workflows/w1': () => ({ body: WORKFLOW }),
    'POST /api/ai/actions/fix-selector': () => actionReply('fix-selector', CANDIDATES),
    ...extra,
  });
}

describe('explain this failure', () => {
  it('explain shows summary, category, evidence and fixes', async () => {
    const { calls } = apiServer();
    const user = userEvent.setup();
    await renderApp('/runs/r48');
    await user.click(await within(main()).findByRole('button', { name: 'Explain this failure' }));
    const card = await within(main()).findByRole('region', { name: 'Why it failed' });
    expect(within(card).getByText('✦ AI')).toBeInTheDocument();
    expect(within(card).getByText('Cause: the test')).toBeInTheDocument();
    expect(within(card).getByText('42').tagName).toBe('STRONG');
    expect(within(card).getByText('Response body: "total": 42')).toBeInTheDocument();
    expect(within(card).getByText('Compare the total as the number 42.')).toBeInTheDocument();
    // What Apply would change, before and after.
    expect(within(card).getByTestId('fix-change-0')).toHaveTextContent(
      'Check 1: $.total equals "42.00" → becomes $.total equals 42',
    );
    expect(within(card).queryByTestId('fix-change-1')).toBeNull();
    expect(
      within(card).getByText('Ask the Orders team whether the type change is intended.'),
    ).toBeInTheDocument();
    expect(
      within(card).getByText('Claude · claude-opus-5-5 · 3,410 tokens in · 280 out'),
    ).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/api/ai/actions/explain-failure')?.body).toEqual({
      action: 'explain-failure',
      subject: { runId: 'r48', stepIndex: 0 },
    });
  });

  it('apply an assertion fix patches the test', async () => {
    const { calls } = apiServer({
      'PATCH /api/test-cases/t1': ({ body }) => ({
        body: { ...TEST_CASE, ...(body as object), updatedAt: '2027-01-02T00:00:00.000Z' },
      }),
    });
    const user = userEvent.setup();
    await renderApp('/runs/r48');
    await user.click(await within(main()).findByRole('button', { name: 'Explain this failure' }));
    const card = await within(main()).findByRole('region', { name: 'Why it failed' });
    await user.click(within(card).getByRole('button', { name: 'Apply' }));
    expect(await within(card).findByText('Saved the test.')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Run again' })).toBeInTheDocument();
    const patch = calls.find((c) => c.method === 'PATCH' && c.path === '/api/test-cases/t1');
    expect(patch?.body).toEqual({
      assertions: [
        { type: 'jsonpath', jsonPath: '$.total', op: 'equals', expected: '42' },
        { type: 'status', op: 'equals', expected: 200 },
      ],
      expectedUpdatedAt: STAMP,
    });
  });

  it('a reopened explanation is cached and Ask again refetches', async () => {
    const { calls } = apiServer({
      'POST /api/ai/actions/explain-failure': ({ body }) =>
        actionReply('explain-failure', EXPLAIN, {
          cached: !(body as { fresh?: boolean }).fresh,
        }),
    });
    const user = userEvent.setup();
    await renderApp('/runs/r48');
    await user.click(await within(main()).findByRole('button', { name: 'Explain this failure' }));
    const card = await within(main()).findByRole('region', { name: 'Why it failed' });
    expect(within(card).getByText(/saved with this run/)).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Ask again' }));
    await waitFor(() =>
      expect(calls.filter((c) => c.path === '/api/ai/actions/explain-failure')).toHaveLength(2),
    );
    expect(calls.filter((c) => c.path === '/api/ai/actions/explain-failure')[1]?.body).toEqual({
      action: 'explain-failure',
      subject: { runId: 'r48', stepIndex: 0 },
      fresh: true,
    });
    const again = await within(main()).findByRole('region', { name: 'Why it failed' });
    expect(within(again).queryByText(/saved with this run/)).toBeNull();
  });

  it('a refusal says the model declined', async () => {
    apiServer({
      'POST /api/ai/actions/explain-failure': () => ({
        status: 422,
        body: { error: { code: 'ai_refused', message: 'The model declined this request.' } },
      }),
    });
    const user = userEvent.setup();
    await renderApp('/runs/r48');
    await user.click(await within(main()).findByRole('button', { name: 'Explain this failure' }));
    const alert = await within(main()).findByRole('alert');
    expect(alert).toHaveTextContent('The model declined this request.');
    expect(within(alert).getByRole('button', { name: 'Ask again' })).toBeInTheDocument();
  });
});

describe('fix with AI', () => {
  it('fix with AI lists candidates and applying saves a version, then Run again starts a run', async () => {
    const { calls } = browserServer({
      'PATCH /api/workflows/w1': ({ body }) => ({
        body: {
          ...WORKFLOW,
          ...(body as object),
          version: 7,
          updatedAt: '2027-01-02T00:00:00.000Z',
        },
      }),
      'POST /api/runs': () => ({ status: 201, body: { runId: 'r51' } }),
      'GET /api/runs/r51': () => ({ body: { ...browserRun, id: 'r51', runNumber: 51 } }),
    });
    const user = userEvent.setup();
    await renderApp('/runs/r50');
    const table = await within(main()).findByRole('table', { name: 'Actions' });
    await user.click(within(table).getByRole('button', { name: 'Fix with AI' }));
    const group = await within(main()).findByRole('group', { name: /Other ways to find/ });
    const first = within(group).getByRole('radio', { name: /role=button\[name="Buy now"\]/ });
    expect(first).toBeChecked();
    expect(within(group).getByText('A test attribute on the same button.')).toBeInTheDocument();
    await user.click(within(group).getByRole('radio', { name: /data-test/ }));
    await user.click(within(group).getByRole('button', { name: 'Use this selector' }));
    expect(await within(group).findByText('Saved as version 7.')).toBeInTheDocument();
    const patch = calls.find((c) => c.method === 'PATCH' && c.path === '/api/workflows/w1');
    const body = patch?.body as { steps: typeof WORKFLOW.steps; expectedUpdatedAt: string };
    expect(body.expectedUpdatedAt).toBe(STAMP);
    expect(body.steps[0]?.browser.actions[1]).toEqual({
      type: 'click',
      selector: '[data-test="buy"]',
      fallbackSelectors: ['#buy-now'],
    });
    expect(calls.find((c) => c.path === '/api/ai/actions/fix-selector')?.body).toEqual({
      action: 'fix-selector',
      subject: { runId: 'r50', stepIndex: 0, actionIndex: 1 },
    });
    await user.click(within(group).getByRole('button', { name: 'Run again' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/api/runs')).toBe(true),
    );
  });

  it('fix with AI on a step of a nested workflow names the step that ran it', async () => {
    const outer = runDetail(
      {
        id: 'r60',
        runNumber: 60,
        refId: 'w2',
        counts: { total: 2, passed: 1, failed: 1, skipped: 0 },
        failure: { stepIndex: 1, stepName: 'Sign in', message: BROWSER.error },
      },
      [
        runStep({ index: 0, stepId: 'o1', name: 'Warm up' }),
        runStep({
          index: 1,
          stepId: 'o2',
          name: 'Sign in',
          type: 'workflow',
          status: 'failed',
          request: null,
          response: null,
          children: [BROWSER],
        }),
      ],
    );
    const { calls } = browserServer({
      'GET /api/runs/r60': () => ({ body: outer }),
      'GET /api/workflows/w2': () => ({
        body: {
          ...WORKFLOW,
          id: 'w2',
          name: 'Outer',
          steps: [
            { ...WORKFLOW.steps[0], id: 'o1' },
            {
              id: 'o2',
              name: 'Sign in',
              type: 'workflow',
              enabled: true,
              continueOnFailure: false,
              workflowId: 'w1',
            },
          ],
        },
      }),
    });
    const user = userEvent.setup();
    await renderApp('/runs/r60');
    const table = await within(main()).findByRole('table', { name: 'Actions' });
    await user.click(await within(table).findByRole('button', { name: 'Fix with AI' }));
    await within(main()).findByRole('group', { name: /Other ways to find/ });
    expect(calls.find((c) => c.path === '/api/ai/actions/fix-selector')?.body).toEqual({
      action: 'fix-selector',
      subject: { runId: 'r60', parentIndex: 1, stepIndex: 0, actionIndex: 1 },
    });
  });

  it('fix with AI after a change elsewhere', async () => {
    const theirs = {
      ...WORKFLOW,
      version: 7,
      updatedAt: '2027-01-02T08:00:00.000Z',
      lastChange: { by: 'Pat Lee', at: '2027-01-02T08:00:00.000Z', via: 'edited', summary: '' },
    };
    let saved = false;
    browserServer({
      'GET /api/workflows/w1': () => ({ body: saved ? theirs : WORKFLOW }),
      'PATCH /api/workflows/w1': () => {
        saved = true;
        return {
          status: 412,
          body: { error: { code: 'PRECONDITION_FAILED', message: 'Changed elsewhere.' } },
        };
      },
    });
    const user = userEvent.setup();
    await renderApp('/runs/r50');
    const table = await within(main()).findByRole('table', { name: 'Actions' });
    await user.click(within(table).getByRole('button', { name: 'Fix with AI' }));
    const group = await within(main()).findByRole('group', { name: /Other ways to find/ });
    await user.click(within(group).getByRole('button', { name: 'Use this selector' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Changed elsewhere' });
    expect(dialog).toHaveTextContent('Pat Lee saved version 7');
    expect(within(group).queryByText(/Saved as version/)).toBeNull();
  });

  it('a viewer sees Explain but not Fix', async () => {
    browserServer({}, 'viewer');
    await renderApp('/runs/r50');
    const table = await within(main()).findByRole('table', { name: 'Actions' });
    expect(
      within(main()).getByRole('button', { name: 'Explain this failure' }),
    ).toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: 'Fix with AI' })).toBeNull();
  });
});
