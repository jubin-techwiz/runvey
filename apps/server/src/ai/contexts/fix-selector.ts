import type { FixSelectorProposal } from '@runvey/contracts';
import { notFound } from '../../errors.ts';
import { RunRepository } from '../../repositories/run-repository.ts';
import { WorkflowRepository } from '../../repositories/test-repositories.ts';
import { untrusted } from '../delimit.ts';
import type { ContextDeps } from './deps.ts';
import { type BuiltContext, findStep } from './format.ts';

export async function fixSelectorContext(
  deps: ContextDeps,
  subject: {
    runId: string;
    parentIndex?: number | undefined;
    stepIndex: number;
    actionIndex: number;
  },
): Promise<BuiltContext<FixSelectorProposal>> {
  const run = await new RunRepository(deps.db).get(subject.runId);
  if (!run) throw notFound('No such run.');
  // A nested workflow's steps sit under the step that ran it.
  const parent =
    subject.parentIndex === undefined ? undefined : findStep(run.steps, subject.parentIndex);
  const step = findStep(parent ? parent.children : run.steps, subject.stepIndex);
  const logged = step.browser?.actions[subject.actionIndex];
  if (!step.browser || !logged) throw notFound("This action isn't in the step.");
  const parts = [
    `The action: #${subject.actionIndex} ${logged.type}, ${logged.status}${logged.selector ? `, selector ${logged.selector}` : ''}.`,
  ];
  if (logged.error) parts.push(`Its error: ${logged.error}`);
  if (run.kind === 'workflow') {
    const workflows = new WorkflowRepository(deps.db);
    let wf = await workflows.get(run.refId);
    if (parent) {
      const runner = wf?.steps.find((s) => s.id === parent.stepId);
      wf = runner?.type === 'workflow' ? await workflows.get(runner.workflowId) : undefined;
    }
    const def = wf?.steps.find((s) => s.id === step.stepId);
    const saved = def?.type === 'browser' ? def.browser.actions[subject.actionIndex] : undefined;
    if (saved && 'selector' in saved) {
      const fallbacks = 'fallbackSelectors' in saved ? (saved.fallbackSelectors ?? []) : [];
      parts.push(
        `As saved: selector ${saved.selector}${fallbacks.length ? `; fallbacks ${fallbacks.join(', ')}` : '; no fallbacks'}.`,
      );
    }
  }
  parts.push(
    `The page was at ${step.browser.finalUrl} when it failed.`,
    step.browser.failureSnapshot
      ? untrusted('page_snapshot', step.browser.failureSnapshot)
      : 'No page snapshot was kept for this step, so judge from the selector and the error.',
  );
  return {
    subjectKind: 'run',
    subjectId: run.id,
    context: parts.join('\n\n'),
  };
}
