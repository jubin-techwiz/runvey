import type { ReviewProposal, WorkflowStep } from '@runvey/contracts';
import { notFound } from '../../errors.ts';
import { WorkflowRepository } from '../../repositories/test-repositories.ts';
import { WorkflowVersionRepository } from '../../repositories/workflow-version-repository.ts';
import { BODY_BYTES, bound } from '../bounds.ts';
import { untrusted } from '../delimit.ts';
import type { ContextDeps } from './deps.ts';
import { type BuiltContext, changeFits, keep, refsOfWorkflow } from './format.ts';

export async function reviewWorkflowContext(
  deps: ContextDeps,
  subject: { workflowId: string; version: number },
): Promise<BuiltContext<ReviewProposal>> {
  const wf = await new WorkflowRepository(deps.db).get(subject.workflowId);
  if (!wf) throw notFound('No such workflow.');
  let steps: WorkflowStep[] = wf.steps;
  let name = wf.name;
  if (subject.version !== wf.version) {
    const v = await new WorkflowVersionRepository(deps.db).get(subject.workflowId, subject.version);
    if (!v) throw notFound('No such version of this workflow.');
    steps = v.content.steps;
    name = v.content.name;
  }
  // Values typed into pages may be secrets; the reviewer doesn't need them.
  const shown = steps.map((s) =>
    s.type === 'browser'
      ? {
          ...s,
          browser: {
            ...s.browser,
            actions: s.browser.actions.map((a) => {
              const { value: _value, ...rest } = a as Record<string, unknown>;
              return rest;
            }),
          },
        }
      : s,
  );
  const refs = refsOfWorkflow(steps);
  return {
    subjectKind: 'workflow',
    subjectId: `${wf.id}:${subject.version}`,
    context: `Workflow "${name}", version ${subject.version}, ${steps.length} steps:\n${untrusted(
      'workflow',
      bound(JSON.stringify(shown, null, 1), BODY_BYTES * 2),
    )}`,
    check: (p) => {
      const { kept, dropped } = keep(
        p.findings,
        (f) => refs.has(f.stepId) && changeFits(f.change, refs),
      );
      return { proposal: { findings: kept }, dropped };
    },
  };
}
