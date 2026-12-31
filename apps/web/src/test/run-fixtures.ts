// Runs as the API returns them, for tests of the Runs pages and Home.

export const runSummary = (over: Record<string, unknown> = {}) => ({
  id: 'r48',
  kind: 'workflow',
  refId: 'w1',
  refName: 'Checkout flow',
  runNumber: 48,
  status: 'failed',
  trigger: { type: 'manual', refId: null, name: null },
  environment: { id: 'e1', name: 'Staging', protected: false },
  environmentSource: 'selected',
  startedAt: '2026-12-27T10:02:00.000Z',
  finishedAt: '2026-12-27T10:02:03.400Z',
  durationMs: 3400,
  counts: { total: 3, passed: 2, failed: 1, skipped: 0 },
  failure: { stepIndex: 2, stepName: 'Pay', message: 'expected status 200, got 402' },
  parentRunId: null,
  startedBy: { id: 'u1', name: 'Olive Owner' },
  createdAt: '2026-12-27T10:02:00.000Z',
  ...over,
});

export const runStep = (over: Record<string, unknown> = {}) => ({
  index: 0,
  stepId: 's1',
  name: 'Sign in',
  type: 'api',
  status: 'passed',
  disabled: false,
  durationMs: 182,
  request: { method: 'POST', url: 'https://staging.example.com/auth/login', headers: {} },
  response: {
    status: 200,
    statusText: 'OK',
    headers: { 'content-type': 'application/json' },
    body: '{"token":"[REDACTED]"}',
    bodyEncoding: 'text',
    sizeBytes: 22,
    truncated: false,
    durationMs: 180,
  },
  assertions: [],
  extracted: {},
  warnings: [],
  error: null,
  curl: null,
  poll: null,
  children: [],
  ...over,
});

export const runDetail = (over: Record<string, unknown> = {}, steps: unknown[] = []) => ({
  resume: null,
  resumedFrom: null,
  ...runSummary(over),
  steps,
  children: [],
});
