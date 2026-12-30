import type { WorkflowStep } from '@runvey/contracts';
import { runSequence } from '../executor.ts';
import { newStep } from '../new-step.ts';
import type { ExecutorDeps, StepHandler } from '../step-registry.ts';

type NestedStep = Extract<WorkflowStep, { type: 'workflow' }>;

export const DELETED_WORKFLOW = 'The workflow this step runs was deleted.';

// Runs another workflow on a copy of the caller's variables; what its steps extract comes back.
export function workflowStepHandler(
  loadWorkflow: ExecutorDeps['loadWorkflow'],
): StepHandler<NestedStep> {
  return {
    type: 'workflow',
    async run(step, ctx, io, index) {
      const who = { id: step.id, name: step.name, type: 'workflow' as const };
      const fail = (error: string) => ({
        step: newStep(index, who, 'error', { error }),
        extracted: {},
      });

      const loop = ctx.callers.findIndex((c) => c.id === step.workflowId);
      if (loop !== -1) {
        const chain = ctx.callers.slice(loop).map((c) => c.name);
        return fail(`This workflow calls itself (${[...chain, chain[0]].join(' → ')}).`);
      }
      const workflow = await loadWorkflow(step.workflowId);
      if (!workflow) return fail(DELETED_WORKFLOW);
      const child = ctx.child(workflow.variables, { id: workflow.id, name: workflow.name });
      if (!io.budget.depthOk(child.callers)) {
        return fail(`Workflows are nested more than ${io.budget.maxDepth} deep.`);
      }

      const started = performance.now();
      const { steps: children } = await runSequence(workflow.steps, child, io);
      const extracted = Object.fromEntries(
        [...child.assigned].map((name) => [name, child.vars[name] as string]),
      );
      const broke = children.some((c) => c.status === 'failed' || c.status === 'error');
      return {
        step: newStep(index, who, broke ? 'failed' : 'passed', {
          durationMs: Math.round(performance.now() - started),
          extracted,
          children,
        }),
        extracted,
        secret: [...child.assigned].filter((n) => child.secretNames.has(n)),
      };
    },
  };
}
