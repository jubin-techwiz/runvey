import type { RunEvent, RunStep, WorkflowStep } from '@runvey/contracts';
import type { RequestRunner } from './request-runner.ts';
import type { RunBudget } from './run-budget.ts';
import type { RunContext } from './run-context.ts';
import { apiStepHandler } from './steps/api-step.ts';
import { transformStepHandler } from './steps/transform-step.ts';
import { workflowStepHandler } from './steps/workflow-step.ts';

export type StepOutcome = {
  step: RunStep;
  // Values for later steps (unmasked; the stored step is masked).
  extracted: Record<string, string>;
  // Names in extracted whose values came from a secret.
  secret?: string[];
};

export type StepIo = {
  emit(e: RunEvent): void;
  signal: AbortSignal;
  budget: RunBudget;
  // Where this sequence sits: [] at the top, [i] inside the workflow step at i, and so on.
  path: number[];
  registry: StepRegistry;
};

export type StepHandler<T extends WorkflowStep = WorkflowStep> = {
  type: T['type'];
  run(step: T, ctx: RunContext, io: StepIo, index: number): Promise<StepOutcome>;
};

// Keyed by step type. A type with no handler (browser, until M3) runs as an error step.
export type StepRegistry = Map<string, StepHandler>;

export type LoadedWorkflow = {
  id: string;
  name: string;
  variables: { name: string; value: string }[];
  steps: WorkflowStep[];
};

export type ExecutorDeps = {
  runner: RequestRunner;
  // In the run's workspace; undefined when it was deleted.
  loadWorkflow(id: string): Promise<LoadedWorkflow | undefined>;
};

export function createStepRegistry(deps: ExecutorDeps): StepRegistry {
  const handlers = [
    apiStepHandler(deps.runner),
    transformStepHandler(),
    workflowStepHandler(deps.loadWorkflow),
  ] as StepHandler[];
  return new Map(handlers.map((h) => [h.type, h]));
}
