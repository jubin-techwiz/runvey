import { z } from 'zod';

// Shared by tests.ts and runs.ts, which would otherwise import each other.

export const TestKind = z.enum(['test-case', 'workflow', 'suite']).meta({ id: 'TestKind' });
export type TestKind = z.infer<typeof TestKind>;

export const RunStatus = z
  .enum(['queued', 'running', 'passed', 'failed', 'error', 'cancelled'])
  .meta({ id: 'RunStatus' });
export type RunStatus = z.infer<typeof RunStatus>;

export const StepStatus = z
  .enum(['passed', 'failed', 'error', 'skipped'])
  .meta({ id: 'StepStatus' });
export type StepStatus = z.infer<typeof StepStatus>;
