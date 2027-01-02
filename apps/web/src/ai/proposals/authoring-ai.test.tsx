import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type FakeHandler, installFakeApi } from '@/test/fake-api.ts';
import { GET_ORDERS, ORDER_ENDPOINTS, ORDERS_SOURCE } from '@/test/fixtures.ts';
import { created, recordingServer, toReview, toSave } from '@/test/recording-fixtures.ts';
import { renderApp } from '@/test/render.tsx';
import { runDetail, runStep } from '@/test/run-fixtures.ts';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const STAMP = '2026-12-27T09:00:00.000Z';
const OK_STATUS = {
  available: true,
  reason: 'ok',
  provider: { label: 'Claude', model: 'claude-opus-5-5' },
};
const reply = (feature: string, proposal: unknown, warnings: string[] = []) => ({
  body: {
    resultId: 'ar1',
    feature,
    proposal,
    warnings,
    usage: { inputTokens: 900, outputTokens: 120 },
    cached: false,
    model: 'claude-opus-5-5',
    createdAt: STAMP,
  },
});
const ai: Record<string, FakeHandler> = { 'GET /api/ai/status': () => ({ body: OK_STATUS }) };

describe('improve with AI', () => {
  it('improve with AI lists suggestions; accept applies, dismiss hides', async () => {
    const api = recordingServer({
      ...ai,
      'POST /api/ai/actions/improve-recording': () =>
        reply('improve-recording', {
          edits: [
            { kind: 'remove', indexes: [4], why: 'It fills the confirmation with the same value.' },
            {
              kind: 'replace-selector',
              index: 3,
              selector: '[data-test="sign-in"]',
              why: 'A test attribute outlasts the label.',
            },
          ],
        }),
    });
    const u = await toReview(api);
    await toSave(u);
    await u.click(within(main()).getByRole('button', { name: 'Improve with AI' }));
    const list = await within(main()).findByRole('list', { name: 'AI suggestions' });
    expect(within(main()).getByText('2 of 2 left')).toBeInTheDocument();
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('It fills the confirmation with the same value.');
    await u.click(within(items[0] as HTMLElement).getByRole('button', { name: 'Accept' }));
    expect(await within(main()).findByText(/Accepted: remove action 5/)).toBeInTheDocument();
    expect(within(main()).getByText('1 of 2 left')).toBeInTheDocument();
    await u.click(within(list).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(within(list).queryAllByRole('listitem')).toHaveLength(0));
    const sent = api.calls.find((c) => c.path === '/api/ai/actions/improve-recording');
    expect(sent?.body).toMatchObject({
      action: 'improve-recording',
      subject: { recordingId: 'rec1' },
    });
    expect(
      (sent?.body as { subject: { actions: unknown[] } } | undefined)?.subject.actions,
    ).toHaveLength(5);
    await u.click(within(main()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(created(api)).toBeDefined());
    const actions = created(api).steps[0]?.browser.actions ?? [];
    expect(actions.some((a) => a.selector === '#confirm-email')).toBe(false);
    expect(actions.some((a) => a.selector === '[data-test="sign-in"]')).toBe(false);
  });
});

// --- A test case, with and without a run ---

const TEST_CASE = {
  id: 't1',
  name: 'Get order',
  description: '',
  tags: [],
  apiId: null,
  environmentId: null,
  request: {
    method: 'GET',
    url: 'https://orders.example.com/orders/8812',
    headers: {},
    query: {},
    pathParams: {},
  },
  assertions: [{ type: 'status', op: 'equals', expected: 200 }],
  createdAt: STAMP,
  updatedAt: STAMP,
};
const lastRun = runDetail({ id: 'r184', kind: 'test-case', refId: 't1', status: 'passed' }, [
  runStep({ name: 'Get order', stepId: null }),
]);
const SUGGESTED = {
  assertions: [
    {
      assertion: { type: 'jsonpath', jsonPath: '$.id', op: 'exists' },
      reason: 'Every order has an id.',
    },
    {
      assertion: { type: 'jsonpath', jsonPath: '$.total', op: 'equals', expected: '42' },
      reason: 'The total this order had.',
    },
    { assertion: { type: 'contains', expected: 'USD' }, reason: 'The currency.' },
  ],
};

function testCaseServer(runs: unknown[], extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    ...ai,
    'GET /api/test-cases/t1': () => ({ body: TEST_CASE }),
    'GET /api/runs': () => ({ body: { runs, total: runs.length } }),
    'GET /api/runs/r184': () => ({ body: lastRun }),
    'POST /api/ai/actions/suggest-assertions': () => reply('suggest-assertions', SUGGESTED),
    ...extra,
  });
}
const assertionsRegion = () => within(main()).getByRole('region', { name: /^Assertions/ });

describe('suggest assertions', () => {
  it('suggest assertions adds the ticked ones', async () => {
    const { calls } = testCaseServer([lastRun]);
    const u = userEvent.setup();
    await renderApp('/tests/t1?kind=test-case');
    await within(main()).findByRole('heading', { name: 'Get order' });
    const region = assertionsRegion();
    await u.click(await within(region).findByRole('button', { name: 'Suggest assertions' }));
    const group = await within(region).findByRole('group', { name: /Tick the ones to add/ });
    const boxes = within(group).getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    for (const b of boxes) expect(b).toBeChecked();
    await u.click(within(group).getByRole('checkbox', { name: /USD/ }));
    await u.click(within(region).getByRole('button', { name: 'Add 2 assertions' }));
    await waitFor(() =>
      expect(within(region).getAllByLabelText(/^Assertion \d+ check$/)).toHaveLength(3),
    );
    expect(within(region).getByDisplayValue('$.total')).toBeInTheDocument();
    expect(within(region).queryByDisplayValue('USD')).toBeNull();
    expect(calls.find((c) => c.path === '/api/ai/actions/suggest-assertions')?.body).toEqual({
      action: 'suggest-assertions',
      subject: { stepRef: { testId: 't1', stepId: null }, runId: 'r184' },
    });
  });

  it('a step with no response offers Send once first', async () => {
    testCaseServer([]);
    await renderApp('/tests/t1?kind=test-case');
    await within(main()).findByRole('heading', { name: 'Get order' });
    const region = assertionsRegion();
    expect(await within(region).findByRole('button', { name: 'Send once' })).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: 'Suggest assertions' })).toBeDisabled();
    expect(
      within(region).getByText(
        "AI suggests assertions from a real response. This step hasn't run yet: send it once first.",
      ),
    ).toBeInTheDocument();
  });
});

// --- The ✦ panel's Generate and Review ---

async function openPanel() {
  const u = userEvent.setup();
  await u.click(screen.getByRole('button', { name: 'AI assistant' }));
  return { u, panel: await screen.findByRole('dialog', { name: 'AI assistant' }) };
}

describe('the panel on an endpoint and a workflow', () => {
  it('generate creates 2 of 3 drafts', async () => {
    const draft = (name: string, path: string) => ({
      name,
      request: { method: 'GET', url: path, headers: {}, query: {}, pathParams: {} },
      assertions: [{ type: 'status', op: 'equals', expected: 200 }],
    });
    const { calls } = installFakeApi({
      ...ai,
      'GET /api/sources': () => ({ body: { sources: [ORDERS_SOURCE] } }),
      'GET /api/apis': () => ({ body: { apis: ORDER_ENDPOINTS, total: 3 } }),
      'GET /api/apis/a1': () => ({ body: GET_ORDERS }),
      'POST /api/ai/actions/generate-tests': () =>
        reply('generate-tests', {
          drafts: [
            draft('Lists orders', '/orders'),
            draft('Filters by status', '/orders?status=open'),
            draft('Rejects a bad status', '/orders?status=nope'),
          ],
        }),
      'POST /api/test-cases': ({ body }) => ({
        status: 201,
        body: { ...TEST_CASE, id: `t-${(body as { name: string }).name}`, ...(body as object) },
      }),
    });
    await renderApp('/apis/s1?endpoint=a1');
    await within(main()).findByRole('heading', { name: 'Orders service' });
    const { u, panel } = await openPanel();
    expect(within(panel).getByText('About: GET /orders')).toBeInTheDocument();
    await u.click(within(panel).getByRole('button', { name: 'Generate tests' }));
    const group = await within(panel).findByRole('group', { name: /Tick the tests to create/ });
    await u.click(within(group).getByRole('checkbox', { name: /Rejects a bad status/ }));
    await u.click(within(panel).getByRole('button', { name: 'Create 2 tests' }));
    expect(await within(panel).findByText('Created 2 tests.')).toBeInTheDocument();
    const posts = calls.filter((c) => c.method === 'POST' && c.path === '/api/test-cases');
    expect(posts.map((c) => (c.body as { name: string }).name)).toEqual([
      'Lists orders',
      'Filters by status',
    ]);
    expect(posts[0]?.body).toMatchObject({ apiId: 'a1' });
    expect(calls.find((c) => c.path === '/api/ai/actions/generate-tests')?.body).toEqual({
      action: 'generate-tests',
      subject: { apiId: 'a1', operationId: 'GET /orders' },
    });
  });

  it('review findings link to their steps', async () => {
    const step = (id: string, name: string) => ({
      id,
      name,
      type: 'api',
      enabled: true,
      continueOnFailure: false,
      apiId: null,
      request: { method: 'GET', url: '/orders', headers: {}, query: {}, pathParams: {} },
      assertions: [],
      extracts: [],
      poll: null,
    });
    const WORKFLOW = {
      id: 'w1',
      name: 'Orders flow',
      description: '',
      tags: [],
      version: 12,
      lastChange: null,
      environmentId: null,
      variables: [],
      steps: [step('s1', 'List'), step('s2', 'Create')],
      createdAt: STAMP,
      updatedAt: STAMP,
    };
    const { calls } = installFakeApi({
      ...ai,
      'GET /api/workflows/w1': () => ({ body: WORKFLOW }),
      'GET /api/workflows/w1/versions': () => ({ body: { versions: [] } }),
      'POST /api/ai/actions/review-workflow': () =>
        reply('review-workflow', {
          findings: [
            { severity: 'warn', stepId: 's2', message: 'Step 2 only checks the status.' },
            { severity: 'info', stepId: null, message: 'The workflow has no description.' },
          ],
        }),
    });
    await renderApp('/tests/w1?kind=workflow');
    await within(main()).findByRole('heading', { name: 'Orders flow' });
    const { u, panel } = await openPanel();
    await u.click(within(panel).getByRole('button', { name: 'Review this workflow' }));
    const findings = await within(panel).findByRole('list', { name: 'Findings' });
    const items = within(findings).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Warning');
    expect(
      within(items[0] as HTMLElement).getByRole('link', { name: 'Go to step 2' }),
    ).toHaveAttribute('href', '/tests/w1?kind=workflow&step=s2');
    expect(within(items[1] as HTMLElement).queryByRole('link')).toBeNull();
    expect(within(panel).getByText(/reviewed version 12/)).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/api/ai/actions/review-workflow')?.body).toEqual({
      action: 'review-workflow',
      subject: { workflowId: 'w1', version: 12 },
    });
  });
});
