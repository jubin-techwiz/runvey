import type {
  ApiDraft,
  BrowserNetworkEntry,
  CaptureRunRequest,
  DraftFromRunRequest,
  RunStep,
  WorkflowStep,
} from '@runvey/contracts';
import { badRequest, conflict, notFound } from '../errors.ts';
import type { RunService } from '../execution/run-service.ts';
import type { RecorderService } from '../recorder/recorder-service.ts';
import type { TestLibraryService } from '../services/test-library-service.ts';
import { eventsToActions } from './actions.ts';
import { buildDraft, type CaptureAction } from './build-draft.ts';

// The three places a draft's calls come from: a stopped recording, a run started to capture them
// (a normal run in History), and a browser step of a stored run (reduced quality).

export type DraftDeps = {
  runs: RunService;
  library: TestLibraryService;
  recorder: RecorderService;
};

const NO_BROWSER_STEP =
  'This workflow has no enabled browser step, so there are no browser calls to convert.';
const NOTHING_STORED =
  'This step stored no browser calls (it is not a browser step, or it ran without recording network calls). Use "Run and capture" instead.';

const MAX_NESTING = 5;

// Whether the steps, or a workflow they run, have an enabled browser step.
async function hasBrowserStep(
  library: TestLibraryService,
  steps: WorkflowStep[],
  seen: Set<string>,
): Promise<boolean> {
  for (const step of steps) {
    if (!step.enabled) continue;
    if (step.type === 'browser') return true;
    if (step.type === 'workflow' && !seen.has(step.workflowId) && seen.size < MAX_NESTING) {
      seen.add(step.workflowId);
      const nested = await library.getWorkflow(step.workflowId).catch(() => undefined);
      if (nested && (await hasBrowserStep(library, nested.steps, seen))) return true;
    }
  }
  return false;
}

export function draftFromRecording(recorder: RecorderService, id: string): ApiDraft {
  const { recording, network, typedValues } = recorder.draftSource(id);
  let host = '';
  try {
    host = new URL(recording.startUrl).host;
  } catch {}
  return buildDraft({
    source: 'recording',
    sourceName: host ? `Recording of ${host}` : 'Recording',
    entries: network,
    actions: eventsToActions(recording.events),
    typedValues,
    secrets: [],
  });
}

export async function draftFromCapture(
  deps: DraftDeps,
  userId: string,
  input: CaptureRunRequest,
  requestId?: string,
): Promise<ApiDraft> {
  const workflow = await deps.library.getWorkflow(input.workflowId);
  if (!(await hasBrowserStep(deps.library, workflow.steps, new Set([workflow.id]))))
    throw badRequest(NO_BROWSER_STEP);
  const { run, capture } = await deps.runs.capture(
    userId,
    {
      target: { kind: 'workflow', id: workflow.id },
      ...(input.environmentId !== undefined ? { environmentId: input.environmentId } : {}),
      ...(input.confirmProduction ? { confirmProduction: true } : {}),
    },
    requestId,
  );
  const draft = buildDraft({
    source: 'capture',
    sourceName: workflow.name,
    entries: capture.steps.flatMap((s) => s.entries),
    actions: capture.steps.map((s) => s.action),
    typedValues: [],
    secrets: [...new Set(capture.steps.flatMap((s) => s.secretValues))],
    truncated: capture.droppedApi > 0,
  });
  if (run.status !== 'passed') {
    const where = run.failure?.stepName ? ` at "${run.failure.stepName}"` : '';
    draft.warnings.push({
      code: 'capture-incomplete',
      message: `The run ended ${run.status}${where}, so the draft has only the calls made until then.`,
    });
  }
  return draft;
}

// A browser step's stored calls, and those of the browser steps of a workflow it ran.
function storedCalls(
  step: RunStep,
  out: { entries: BrowserNetworkEntry[]; actions: CaptureAction[] },
) {
  const network = step.browser?.network ?? [];
  if (network.length) {
    const first = Math.min(...network.map((e) => e.startedAt));
    out.actions.push({ key: step.stepId ?? String(step.index), label: step.name, at: first - 1 });
    out.entries.push(...network);
  }
  for (const child of step.children) storedCalls(child, out);
}

export async function draftFromRun(
  runs: RunService,
  input: DraftFromRunRequest,
): Promise<ApiDraft> {
  const run = await runs.get(input.runId);
  const step = run.steps.find((s) => s.index === input.stepIndex);
  if (!step) throw notFound('No such step in this run.');
  const found = { entries: [] as BrowserNetworkEntry[], actions: [] as CaptureAction[] };
  storedCalls(step, found);
  if (!found.entries.length) throw conflict(NOTHING_STORED);
  return buildDraft({
    source: 'latest-run',
    sourceName: run.refName,
    ...found,
    typedValues: [],
    secrets: [],
    reducedQuality: true,
  });
}
