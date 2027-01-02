import type { Assertion, RequestSpec, RunStep, SuggestAssertionsProposal } from '@runvey/contracts';
import { notFound } from '../../errors.ts';
import { RunRepository, type RunWithSteps } from '../../repositories/run-repository.ts';
import { TestCaseRepository, WorkflowRepository } from '../../repositories/test-repositories.ts';
import type { ContextDeps } from './deps.ts';
import { type BuiltContext, formatStep, noResponse } from './format.ts';

export async function suggestAssertionsContext(
  deps: ContextDeps,
  subject: { stepRef: { testId: string; stepId: string | null }; runId?: string | undefined },
): Promise<BuiltContext<SuggestAssertionsProposal>> {
  const { testId, stepId } = subject.stepRef;
  let spec: { name: string; request: RequestSpec; assertions: Assertion[] };
  if (stepId === null) {
    const test = await new TestCaseRepository(deps.db).get(testId);
    if (!test) throw notFound('No such test.');
    spec = { name: test.name, request: test.request, assertions: test.assertions };
  } else {
    const wf = await new WorkflowRepository(deps.db).get(testId);
    const step = wf?.steps.find((s) => s.id === stepId);
    if (step?.type !== 'api') throw notFound('No such API step.');
    spec = { name: step.name, request: step.request, assertions: step.assertions };
  }
  const runs = new RunRepository(deps.db);
  const run: RunWithSteps | undefined = subject.runId
    ? await runs.get(subject.runId)
    : await runs.latestFor(testId);
  const ran = (run?.steps as RunStep[] | undefined)?.find((s) =>
    stepId === null ? s.index === 0 : s.stepId === stepId,
  );
  if (!ran?.response) throw noResponse();
  return {
    subjectKind: run ? 'run' : 'test',
    subjectId: run?.id ?? testId,
    context: [
      `Step "${spec.name}": ${spec.request.method} ${spec.request.url}`,
      `Its assertions now: ${JSON.stringify(spec.assertions)}`,
      'Its latest run:',
      formatStep(ran),
    ].join('\n\n'),
  };
}
