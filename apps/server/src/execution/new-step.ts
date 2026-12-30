import type { RunStep, StepType } from '@runvey/contracts';

export type Identity = { id: string | null; name: string; type: StepType };

// A step result with nothing filled in yet.
export function newStep(
  index: number,
  who: Identity,
  status: RunStep['status'],
  extra: Partial<RunStep> = {},
): RunStep {
  return {
    index,
    stepId: who.id,
    name: who.name,
    type: who.type,
    status,
    disabled: false,
    durationMs: 0,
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
    ...extra,
  };
}
