import type { ExplainProposal, RunStep } from '@runvey/contracts';
import { notFound } from '../../errors.ts';
import { RunRepository } from '../../repositories/run-repository.ts';
import { WorkflowRepository } from '../../repositories/test-repositories.ts';
import type { ContextDeps } from './deps.ts';
import {
  type BuiltContext,
  changeFits,
  findStep,
  formatDefinition,
  formatStep,
  keep,
  refsOfRun,
} from './format.ts';

export async function explainFailureContext(
  deps: ContextDeps,
  subject: { runId: string; stepIndex: number },
): Promise<BuiltContext<ExplainProposal>> {
  const runs = new RunRepository(deps.db);
  const run = await runs.get(subject.runId);
  if (!run) throw notFound('No such run.');
  const step = findStep(run.steps, subject.stepIndex);
  const parts = [
    `Test: "${run.refName}" (${run.kind}), run #${run.runNumber}, ${run.status}${run.environment ? `, environment ${run.environment.name}` : ''}.`,
    'The failing step:',
    formatStep(step),
  ];
  if (run.kind === 'workflow') {
    const wf = await new WorkflowRepository(deps.db).get(run.refId);
    const def = wf?.steps.find((s) => s.id === step.stepId);
    if (def) parts.push('The step as saved now:', formatDefinition(def));
  }
  const previous = await runs.previousPassing(run.refId, run.createdAt);
  if (previous) {
    const before = (previous.steps as RunStep[]).find(
      (s) => (step.stepId !== null && s.stepId === step.stepId) || s.index === step.index,
    );
    parts.push(
      `The previous passing run of this test: run #${previous.runNumber}.`,
      before
        ? `Then this step was ${before.status} in ${before.durationMs} ms${before.response ? ` with status ${before.response.status}` : ''}; now it is ${step.status} in ${step.durationMs} ms${step.response ? ` with status ${step.response.status}` : ''}.`
        : 'That run had no matching step.',
    );
  } else {
    parts.push('No earlier run of this test passed.');
  }
  const refs = refsOfRun(run.steps as RunStep[]);
  return {
    subjectKind: 'run',
    subjectId: run.id,
    context: parts.join('\n\n'),
    check: (p) => {
      const { kept, dropped } = keep(p.fixes, (f) => changeFits(f.change, refs));
      return { proposal: { ...p, fixes: kept }, dropped };
    },
  };
}
