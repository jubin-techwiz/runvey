import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect } from 'vitest';
import { type FakeHandler, installFakeApi } from '@/test/fake-api.ts';
import { FakeEventSource } from '@/test/fake-event-source.ts';
import { STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

// A stopped recording and its review, as the API returns them, for the recorder's tests.

const main = () => screen.getByRole('main');

export const STAMP = '2026-12-30T10:00:00.000Z';
export const REC = {
  id: 'rec1',
  startUrl: 'https://shop.example/',
  environmentId: 'e1',
  status: 'recording',
  startedAt: STAMP,
  expiresAt: '2026-12-30T13:00:00.000Z',
  events: [],
};

export const REVIEW = {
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

export function recordingServer(extra: Record<string, FakeHandler> = {}) {
  return installFakeApi({
    'GET /api/environments': () => ({ body: { environments: [STAGING] } }),
    'GET /api/preferences/environment': () => ({ body: { environmentId: 'e1' } }),
    'POST /api/recordings': () => ({ status: 201, body: REC }),
    'POST /api/recordings/rec1/stop': () => ({ body: { ...REC, status: 'stopped' } }),
    'POST /api/recordings/rec1/review': () => ({ body: REVIEW }),
    'DELETE /api/recordings/rec1': () => ({ body: { ok: true } }),
    'POST /api/recordings/rec1/secrets': (call) => ({
      body: { saved: (call.body as { names: string[] }).names, kept: [] },
    }),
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

export type Saved = {
  name: string;
  environmentId: string | null;
  variables: { name: string; value: string }[];
  steps: { browser: { actions: Record<string, unknown>[]; extracts: unknown[] } }[];
};
export const created = (api: ReturnType<typeof recordingServer>) =>
  api.calls.find((c) => c.method === 'POST' && c.path === '/api/workflows')?.body as Saved;

export async function toReview(api: ReturnType<typeof recordingServer>) {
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

export const next = (u: ReturnType<typeof userEvent.setup>) =>
  u.click(within(main()).getByRole('button', { name: 'Next' }));
export const stage = () =>
  within(within(main()).getByRole('list', { name: 'Review stages' }))
    .getAllByRole('listitem')
    .find((li) => li.getAttribute('aria-current') === 'step')?.textContent;

export async function toSave(u: ReturnType<typeof userEvent.setup>) {
  while (stage() !== 'Save') await next(u);
}
