import fs from 'node:fs';
import path from 'node:path';

export const PORT = 4100;
export const STATE_DIR = path.resolve(import.meta.dirname, '.state');
// The owner's signed-in browser state, saved by the journey and reused by the other specs.
export const OWNER_STATE = path.join(STATE_DIR, 'owner.json');

export type RunState = {
  setupCode: string;
  apiBase: string;
  apiId?: string;
  // Left by the M2 journey for the page checks: a test case and its failed run.
  testId?: string;
  runId?: string;
  // Left by the M3a journey: a passed run with a browser step and its screenshot.
  browserRunId?: string;
  // Left by the M3b journey: the workflow it edited and restored, and the run resumed from step 2.
  workflowId?: string;
  resumedRunId?: string;
  // Left by the M4a journey: the schedule it created and ran now.
  scheduleId?: string;
  // Left by the M4a.5 journey: the suite on several services and the environment it lacks a URL in.
  servicesSuiteId?: string;
  stagingEnvironmentId?: string;
  // Left by the M4b journey: the schedule's run that AI explained.
  explainedRunId?: string;
};

export function readState(): RunState {
  return JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'run.json'), 'utf8')) as RunState;
}

export function writeState(patch: Partial<RunState>): void {
  const file = path.join(STATE_DIR, 'run.json');
  fs.writeFileSync(file, JSON.stringify({ ...readState(), ...patch }));
}
