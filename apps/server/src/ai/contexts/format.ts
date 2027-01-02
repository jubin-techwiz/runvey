import type { AiChange, RunStep, WorkflowStep } from '@runvey/contracts';
import { HttpError, notFound } from '../../errors.ts';
import { REDACTED } from '../../security/redact.ts';
import { BODY_BYTES, bound, boundLines, LOG_LINES } from '../bounds.ts';
import { untrusted } from '../delimit.ts';

export const DROPPED_WARNING =
  "A suggestion pointed at a step that isn't there, so it was left out.";

// What a built context is: the text sent, the subject its result is stored under, values only this
// call knows are secret, and a check that drops suggestions pointing at things that aren't there.
export type BuiltContext<P> = {
  subjectKind: string;
  subjectId: string;
  context: string;
  extraSecrets?: string[];
  check?: (proposal: P) => { proposal: P; dropped: number };
};

const json = (v: unknown) => JSON.stringify(v, null, 1);
const headers = (h: Record<string, string>) =>
  Object.entries(h)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');

export function formatStep(step: RunStep, label = 'step'): string {
  const parts: string[] = [
    `Step ${step.index} "${step.name}" (${step.type}, stepId ${step.stepId ?? 'null'}): ${step.status}, ${step.durationMs} ms`,
  ];
  if (step.error) parts.push(`Error: ${step.error}`);
  if (step.warnings.length)
    parts.push(`Warnings:\n${step.warnings.map((w) => `- ${w}`).join('\n')}`);
  if (step.request) {
    const r = step.request;
    parts.push(
      untrusted(
        'request',
        `${r.method} ${r.url}\n${headers(r.headers)}\n\n${bound(r.body ?? '', BODY_BYTES)}`,
      ),
    );
  }
  if (step.response) {
    const r = step.response;
    parts.push(
      untrusted(
        'response',
        `${r.status} ${r.statusText} (${r.durationMs} ms, ${r.sizeBytes} bytes${r.truncated ? ', cut' : ''})\n${headers(r.headers)}\n\n${
          r.bodyEncoding === 'base64' ? '(binary body)' : bound(r.body, BODY_BYTES)
        }`,
      ),
    );
  }
  if (step.assertions.length) {
    parts.push(
      `Assertions (index: result):\n${step.assertions
        .map(
          (a, i) =>
            `${i}: ${a.passed ? 'passed' : 'FAILED'} ${a.name}${a.expected !== undefined ? `; expected ${a.expected}` : ''}${
              a.actual !== undefined ? `; actual ${a.actual}` : ''
            }${a.detail ? `; ${a.detail}` : ''}`,
        )
        .join('\n')}`,
    );
  }
  const names = Object.keys(step.extracted);
  if (names.length)
    parts.push(
      `Extracted variables (values hidden): ${names.map((n) => `${n}=${REDACTED}`).join(', ')}`,
    );
  if (step.browser) parts.push(formatBrowser(step));
  for (const child of step.children) parts.push(formatStep(child, 'child'));
  return `${label === 'child' ? '  ' : ''}${parts.join('\n')}`;
}

function formatBrowser(step: RunStep): string {
  const b = step.browser;
  if (!b) return '';
  const actions = b.actions
    .map(
      (a) =>
        `${a.index}: ${a.type} ${a.status}${a.selector ? ` selector ${a.selector}` : ''}${a.usedSelector ? ` (matched ${a.usedSelector})` : ''}${
          a.error ? ` — ${a.error}` : ''
        }`,
    )
    .join('\n');
  const errors = b.console.filter((c) => c.level === 'error').map((c) => c.text);
  const failed = b.network.filter((n) => n.status === undefined || n.status >= 400);
  const out = [`Browser actions (index: result):\n${actions}`, `Final URL: ${b.finalUrl}`];
  if (errors.length)
    out.push(untrusted('console_errors', boundLines(errors.join('\n'), LOG_LINES)));
  if (failed.length) {
    out.push(
      untrusted(
        'failed_requests',
        failed
          .slice(0, 20)
          .map(
            (n) =>
              `${n.method} ${n.url} → ${n.status ?? 'no response'}${n.responseBody ? `\n${bound(n.responseBody, 2048)}` : ''}`,
          )
          .join('\n'),
      ),
    );
  }
  out.push(
    b.failureSnapshot
      ? untrusted('page_snapshot', b.failureSnapshot)
      : 'No page snapshot was kept for this step.',
  );
  return out.join('\n');
}

// The step's description as saved, without typed values (a fill's value may be a secret).
export function formatDefinition(step: WorkflowStep): string {
  if (step.type === 'browser') {
    const actions = step.browser.actions.map((a, i) => {
      const { value: _value, ...rest } = a as Record<string, unknown>;
      return `${i}: ${JSON.stringify(rest)}`;
    });
    return `Step "${step.name}" (browser, stepId ${step.id}):\n${actions.join('\n')}`;
  }
  if (step.type === 'api') {
    return `Step "${step.name}" (api, stepId ${step.id}): ${step.request.method} ${step.request.url}\nAssertions: ${json(step.assertions)}`;
  }
  return `Step "${step.name}" (${step.type}, stepId ${step.id})`;
}

export function findStep(steps: unknown[], index: number): RunStep {
  const step = (steps as RunStep[]).find((s) => s.index === index);
  if (!step) throw notFound("This step isn't in the run.");
  return step;
}

export const noResponse = () =>
  new HttpError(409, 'CONFLICT', "Run this step once first, so there's a response to look at.");

// What each step can be pointed at: its assertions and browser actions.
export type StepRefs = Map<string | null, { assertions: number; actions: number }>;

export function refsOfRun(steps: RunStep[]): StepRefs {
  const refs: StepRefs = new Map();
  const add = (s: RunStep) => {
    refs.set(s.stepId, {
      assertions: s.assertions.length,
      actions: s.browser?.actions.length ?? 0,
    });
    for (const c of s.children) add(c);
  };
  for (const s of steps) add(s);
  return refs;
}

export function refsOfWorkflow(steps: WorkflowStep[]): StepRefs {
  const refs: StepRefs = new Map([[null, { assertions: 0, actions: 0 }]]);
  for (const s of steps) {
    refs.set(s.id, {
      assertions: s.type === 'api' ? s.assertions.length : 0,
      actions: s.type === 'browser' ? s.browser.actions.length : 0,
    });
  }
  return refs;
}

export function changeFits(change: AiChange | undefined, refs: StepRefs): boolean {
  if (!change) return true;
  const ref = refs.get(change.stepId);
  if (!ref) return false;
  if (change.kind === 'assertion')
    return change.replaceIndex === undefined || change.replaceIndex < ref.assertions;
  if (change.kind === 'selector') return change.actionIndex < ref.actions;
  return change.actionIndex === undefined || change.actionIndex < ref.actions;
}

// Keeps the items that fit, counting the rest.
export function keep<T>(items: T[], fits: (item: T) => boolean): { kept: T[]; dropped: number } {
  const kept = items.filter(fits);
  return { kept, dropped: items.length - kept.length };
}
