import type { Run, RunStatus, RunSummary, StepStatus } from '@runvey/contracts';
import { reasonOf } from '../execution/run-service.ts';

// JUnit XML: the format every CI system already turns into a test report. One <testsuite> per
// run; one <testcase> per member run of a suite, or per top-level step of a test case or workflow.
// Failure lines are the masked one-liners Runvey shows everywhere, never request or response bodies.

type CaseStatus = 'passed' | 'failed' | 'error' | 'skipped';
type Case = { name: string; timeMs: number | null; status: CaseStatus; message?: string };

// XML 1.0 forbids most control characters even escaped; one stray byte would make the file unreadable.
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

const xmlEscape = (s: string): string =>
  s
    .replace(INVALID_XML, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/\r?\n/g, '&#10;');

const seconds = (ms: number | null): string => (Math.max(0, ms ?? 0) / 1000).toFixed(3);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 300);

const fromStep = (status: StepStatus): CaseStatus => status;

function fromRun(status: RunStatus): CaseStatus {
  if (status === 'passed') return 'passed';
  if (status === 'failed') return 'failed';
  if (status === 'error') return 'error';
  // Cancelled, or never finished: it didn't run to a result.
  return 'skipped';
}

function memberCase(member: RunSummary): Case {
  const status = fromRun(member.status);
  return {
    name: member.refName,
    timeMs: member.durationMs,
    status,
    ...(status === 'failed' || status === 'error'
      ? { message: oneLine(member.failure?.message ?? 'This run did not pass.') }
      : {}),
  };
}

function casesOf(run: Run): Case[] {
  if (run.kind === 'suite') return run.children.map(memberCase);
  return run.steps
    .filter((s) => !s.disabled)
    .map((s) => {
      const status = fromStep(s.status);
      return {
        name: s.name,
        timeMs: s.durationMs,
        status,
        ...(status === 'failed' || status === 'error' ? { message: oneLine(reasonOf(s)) } : {}),
      };
    });
}

export function toJUnit(run: Run): string {
  const cases = casesOf(run);
  const broken = (c: Case) => c.status === 'failed' || c.status === 'error';
  const listed = cases.filter(broken).length;
  if (cases.length === 0 && (run.status === 'failed' || run.status === 'error')) {
    // Nothing ran (its test was deleted, Runvey restarted …): the pipeline must still see a failure.
    cases.push({
      name: run.refName,
      timeMs: run.durationMs,
      status: 'error',
      message: oneLine(run.failure?.message ?? 'The run did not produce any results.'),
    });
  } else if (run.counts.failed > listed) {
    // More failed than can be listed (a member that couldn't start, or details no longer kept):
    // the report must not come out green because of that.
    const missing = run.counts.failed - listed;
    cases.push({
      name: `${missing} more failed (not listed)`,
      timeMs: null,
      status: 'error',
      message: oneLine(run.failure?.message ?? `${missing} failed but could not be listed.`),
    });
  }

  const count = (s: CaseStatus) => cases.filter((c) => c.status === s).length;
  const totals = `tests="${cases.length}" failures="${count('failed')}" errors="${count('error')}" skipped="${count('skipped')}" time="${seconds(run.durationMs)}"`;
  const suiteName = xmlEscape(run.refName);
  const timestamp = run.startedAt ? ` timestamp="${run.startedAt.replace(/\.\d+Z$|Z$/, '')}"` : '';
  const lines = cases.map((c) => {
    const open = `    <testcase classname="${suiteName}" name="${xmlEscape(c.name)}" time="${seconds(c.timeMs)}"`;
    if (c.status === 'passed') return `${open}/>`;
    if (c.status === 'skipped') return `${open}><skipped/></testcase>`;
    const tag = c.status === 'failed' ? 'failure' : 'error';
    const type = c.status === 'failed' ? 'AssertionError' : 'Error';
    return `${open}><${tag} message="${xmlEscape(c.message ?? '')}" type="${type}"/></testcase>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="${suiteName}" ${totals}>`,
    `  <testsuite name="${suiteName}" ${totals}${timestamp}>`,
    ...lines,
    '  </testsuite>',
    '</testsuites>',
    '',
  ].join('\n');
}
