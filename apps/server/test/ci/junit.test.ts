import type { Run, RunStep, RunSummary } from '@runvey/contracts';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import { toJUnit } from '../../src/ci/junit.ts';

const summary = (over: Partial<RunSummary> = {}): RunSummary => ({
  id: 'run_1',
  kind: 'workflow',
  refId: 'wf_1',
  refName: 'Checkout flow',
  runNumber: 7,
  status: 'failed',
  trigger: { type: 'ci', refId: 'tok_1', name: 'Pipeline' },
  environment: null,
  environmentSource: 'none',
  startedAt: '2026-12-31T09:00:00.000Z',
  finishedAt: '2026-12-31T09:00:02.500Z',
  durationMs: 2500,
  counts: { total: 4, passed: 1, failed: 2, skipped: 1 },
  failure: { stepIndex: 1, stepName: 'Pay', message: 'Expected 200, got 500' },
  parentRunId: null,
  startedBy: null,
  alerts: null,
  createdAt: '2026-12-31T09:00:00.000Z',
  ...over,
});

const step = (over: Partial<RunStep> = {}): RunStep => ({
  index: 0,
  stepId: null,
  name: 'Step',
  type: 'request',
  status: 'passed',
  disabled: false,
  durationMs: 100,
  request: null,
  response: null,
  assertions: [],
  extracted: {},
  warnings: [],
  error: null,
  curl: null,
  poll: null,
  browser: null,
  children: [],
  ...over,
});

const run = (over: Partial<Run> = {}): Run => ({
  ...summary(),
  steps: [],
  children: [],
  resume: null,
  resumedFrom: null,
  ...over,
});

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@' });
type Case = Record<string, unknown> & { '@name': string };
function parse(xml: string) {
  expect(XMLValidator.validate(xml)).toBe(true);
  const doc = parser.parse(xml) as {
    testsuites: { testsuite: Record<string, unknown> & { testcase?: Case | Case[] } };
  };
  const suite = doc.testsuites.testsuite;
  const cases = suite.testcase === undefined ? [] : [suite.testcase].flat();
  return { suite, cases };
}

describe('toJUnit', () => {
  it('is well-formed, with the totals and the time', () => {
    const xml = toJUnit(
      run({
        steps: [
          step({ index: 0, name: 'Sign in', status: 'passed', durationMs: 400 }),
          step({ index: 1, name: 'Pay', status: 'failed', error: 'Expected 200, got 500' }),
          step({ index: 2, name: 'Receipt', status: 'error', error: 'socket hang up' }),
          step({ index: 3, name: 'Logout', status: 'skipped' }),
          step({ index: 4, name: 'Off in the editor', status: 'skipped', disabled: true }),
        ],
      }),
    );
    const { suite, cases } = parse(xml);
    expect(suite).toMatchObject({
      '@tests': '4',
      '@failures': '1',
      '@errors': '1',
      '@skipped': '1',
      '@time': '2.500',
    });
    expect(cases.map((c) => c['@name'])).toEqual(['Sign in', 'Pay', 'Receipt', 'Logout']);
    expect(cases[1]?.failure).toMatchObject({ '@message': 'Expected 200, got 500' });
    expect(cases[2]?.error).toMatchObject({ '@message': 'socket hang up' });
    expect(cases[0]?.['@time']).toBe('0.400');
  });

  it('keeps names with markup characters intact', () => {
    const name = 'A <b> & "quoted" \'one\'';
    const xml = toJUnit(run({ refName: name, status: 'passed', steps: [step({ name })] }));
    const { suite, cases } = parse(xml);
    expect(suite['@name']).toBe(name);
    expect(cases[0]?.['@name']).toBe(name);
  });

  it('strips characters XML forbids', () => {
    const xml = toJUnit(
      run({ steps: [step({ name: 'bell\u0007 nul\u0000', status: 'failed', error: 'x\u0007y' })] }),
    );
    expect(xml.includes('\u0000') || xml.includes('\u0007')).toBe(false);
    const { cases } = parse(xml);
    expect(cases[0]?.['@name']).toBe('bell nul');
  });

  it('an empty passing run is valid with no tests', () => {
    const { suite } = parse(
      toJUnit(
        run({
          status: 'passed',
          failure: null,
          counts: { total: 0, passed: 0, failed: 0, skipped: 0 },
        }),
      ),
    );
    expect(suite['@tests']).toBe('0');
  });

  it('a run where nothing ran still fails, with the reason', () => {
    const { suite, cases } = parse(
      toJUnit(
        run({
          status: 'error',
          counts: { total: 0, passed: 0, failed: 0, skipped: 0 },
          failure: {
            stepIndex: -1,
            stepName: '',
            message: 'The test this run was set up for was deleted.',
          },
        }),
      ),
    );
    expect(suite['@errors']).toBe('1');
    expect(cases[0]?.error).toMatchObject({
      '@message': 'The test this run was set up for was deleted.',
    });
  });

  it("adds failures the run counted but couldn't list, so the totals match", () => {
    const child = (over: Partial<RunSummary>) => summary({ parentRunId: 'run_1', ...over });
    const { suite, cases } = parse(
      toJUnit(
        run({
          kind: 'suite',
          counts: { total: 3, passed: 1, failed: 2, skipped: 0 },
          children: [
            child({ id: 'm1', refName: 'Login', status: 'passed', failure: null }),
            child({ id: 'm2', refName: 'Search', status: 'failed' }),
          ],
        }),
      ),
    );
    expect(cases.map((c) => c['@name'])).toEqual(['Login', 'Search', '1 more failed (not listed)']);
    expect(Number(suite['@failures']) + Number(suite['@errors'])).toBe(2);
  });
});
