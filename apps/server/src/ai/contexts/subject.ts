import type { AiSubject, RunStep } from '@runvey/contracts';
import { notFound } from '../../errors.ts';
import { DefinitionRepository } from '../../repositories/definition-repository.ts';
import { RunRepository } from '../../repositories/run-repository.ts';
import { ScheduleRepository } from '../../repositories/schedule-repository.ts';
import {
  SuiteRepository,
  TestCaseRepository,
  WorkflowRepository,
} from '../../repositories/test-repositories.ts';
import { bound, SNAPSHOT_BYTES } from '../bounds.ts';
import type { ContextDeps } from './deps.ts';
import { formatDefinition, formatStep } from './format.ts';

const MISSING = "The page's object no longer exists.";

// A summary of the object the chat is about (the page the person is on). Failing steps in full,
// the rest by name; bounded, and redacted by the caller with everything else.
export async function subjectSummary(
  deps: Pick<ContextDeps, 'db'>,
  subject: AiSubject,
): Promise<string> {
  const { db } = deps;
  const text = await (async () => {
    switch (subject.kind) {
      case 'run': {
        const run = await new RunRepository(db).get(subject.id);
        if (!run) throw notFound(MISSING);
        const steps = run.steps as RunStep[];
        const failing = steps.filter((s) => s.status === 'failed' || s.status === 'error');
        return [
          `Run #${run.runNumber} of "${run.refName}" (${run.kind}): ${run.status}${run.durationMs !== null ? `, ${run.durationMs} ms` : ''}${run.environment ? `, environment ${run.environment.name}` : ''}.`,
          `Steps: ${steps.map((s) => `${s.index} "${s.name}" ${s.status}`).join('; ')}`,
          ...failing.map((s) => formatStep(s)),
          ...(failing.length === 0 ? steps.slice(0, 3).map((s) => formatStep(s)) : []),
        ].join('\n\n');
      }
      case 'test': {
        const test = await new TestCaseRepository(db).get(subject.id);
        if (!test) throw notFound(MISSING);
        return `Test "${test.name}": ${test.request.method} ${test.request.url}\nAssertions: ${JSON.stringify(test.assertions)}`;
      }
      case 'workflow': {
        const wf = await new WorkflowRepository(db).get(subject.id);
        if (!wf) throw notFound(MISSING);
        return [
          `Workflow "${wf.name}" (version ${wf.version}), ${wf.steps.length} steps:`,
          ...wf.steps.map(formatDefinition),
        ].join('\n');
      }
      case 'suite': {
        const suite = await new SuiteRepository(db).get(subject.id);
        if (!suite) throw notFound(MISSING);
        return `Suite "${suite.name}" with ${suite.members.length} members: ${JSON.stringify(suite.members)}`;
      }
      case 'api': {
        const def = await new DefinitionRepository(db).findById(subject.id);
        if (!def) throw notFound(MISSING);
        return `API endpoint ${def.method} ${def.path}${def.summary ? `: ${def.summary}` : ''}\n${JSON.stringify({ parameters: def.parameters, requestBody: def.requestBody, responses: def.responses })}`;
      }
      case 'schedule': {
        const s = await new ScheduleRepository(db).findById(subject.id);
        if (!s) throw notFound(MISSING);
        return `Schedule "${s.name}": runs ${s.targetKind} ${s.targetId} on "${s.cron}" (${s.timezone}), overlap ${s.overlap}, ${s.enabled ? 'on' : 'off'}.`;
      }
    }
  })();
  return bound(text, SNAPSHOT_BYTES);
}
