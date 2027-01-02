import {
  type BrowserNetworkEntry,
  type BrowserOperation,
  type BrowserPacing,
  type BrowserScreenshot,
  type BrowserStepResult,
  NETWORK_BODY_BYTES,
} from '@runvey/contracts';
import type { Page } from 'playwright-core';
import type { KnownSecrets } from '../security/known-secrets.ts';
import { ActionFailed, type BrowserRunState, runActions } from './actions.ts';
import { runBrowserExtracts } from './extracts.ts';
import { captureFailureSnapshot } from './failure-snapshot.ts';
import type { NetworkCaptures } from './network-captures.ts';
import { NetworkRecorder, type RecordedEntry } from './network-recorder.ts';
import { CANCELLED, type RunSessions } from './run-sessions.ts';
import type { ScreenshotSink } from './screenshot-sink.ts';
import { SCREENSHOTS_PER_RUN, SCREENSHOTS_PER_STEP } from './screenshot-store.ts';
import {
  type BrowserSecrets,
  missingValueError,
  resolveActionSecrets,
  resolveBrowserValue,
  withheldError,
  withheldWarning,
} from './secrets.ts';

// Runs one browser step in its run's context: the actions, then the extracts, then what the step
// keeps (network log, console, screenshots). The result is masked again by maskStep before it is
// stored or streamed; bodies are masked here first, so a secret can't survive by being cut in two.

export type BrowserStepDeps = {
  sessions: RunSessions;
  screenshots: ScreenshotSink;
  // RUNVEY_BROWSER_TIMEOUT_MS: each action's timeout unless the step or action sets one.
  timeoutMs: number;
  // Screenshots one step keeps (50); the run's own limit is the sink's.
  screenshotsPerStep?: number;
  // For the warning when the sink stops keeping them (300).
  screenshotsPerRun?: number;
  // The run's live view, told which page the run is showing.
  live?: { setActivePage(runId: string, page: Page): void };
  // Runs capturing their calls for an API draft.
  captures?: NetworkCaptures;
};

export type BrowserStepInput = {
  runId: string;
  workspaceId: string;
  signal: AbortSignal;
  // The run's pacing, over the step's own.
  pacing?: BrowserPacing | undefined;
  // Variables already filled in; secret ones are still markers.
  op: BrowserOperation;
  secrets: BrowserSecrets;
  known: KnownSecrets;
  // The workflow step, for a capture's grouping.
  step?: { id: string; name: string };
  // Action index → the variables it uses that have no value. Such an action fails before it acts.
  missing?: ReadonlyMap<number, string[]>;
};

export type BrowserStepOutput = {
  status: 'passed' | 'failed' | 'error';
  error: string | null;
  result: BrowserStepResult | null;
  extracted: Record<string, string>;
  warnings: string[];
  durationMs: number;
};

const SCREENSHOT_TIMEOUT_MS = 10_000;

const cutBody = (text: string, known: KnownSecrets) => {
  const masked = known.mask(text);
  const buf = Buffer.from(masked, 'utf8');
  return buf.length <= NETWORK_BODY_BYTES
    ? { text: masked, cut: false }
    : { text: buf.subarray(0, NETWORK_BODY_BYTES).toString('utf8'), cut: true };
};

function keep(entry: RecordedEntry, known: KnownSecrets): BrowserNetworkEntry {
  const out: BrowserNetworkEntry = { ...entry };
  if (entry.requestBody !== undefined) {
    const body = cutBody(entry.requestBody, known);
    out.requestBody = body.text;
    if (body.cut || entry.requestTruncated) out.requestTruncated = true;
  }
  if (entry.responseBody !== undefined) {
    const body = cutBody(entry.responseBody, known);
    out.responseBody = body.text;
    if (body.cut || entry.responseTruncated) out.responseTruncated = true;
  }
  return out;
}

const urlOf = (page: Page) => {
  try {
    return page.url();
  } catch {
    return '';
  }
};

export async function executeBrowserStep(
  deps: BrowserStepDeps,
  input: BrowserStepInput,
): Promise<BrowserStepOutput> {
  const started = Date.now();
  const took = () => Date.now() - started;
  const { op, signal, secrets } = input;
  const failed = (error: string): BrowserStepOutput => ({
    status: 'error',
    error,
    result: null,
    extracted: {},
    warnings: [],
    durationMs: took(),
  });
  // Why it stopped: a cancel, or the run's time limit (its message is the signal's reason).
  const stopped = () => (typeof signal.reason === 'string' ? signal.reason : CANCELLED);
  if (signal.aborted) return failed(stopped());

  let browser: BrowserRunState['browser'];
  try {
    browser = await deps.sessions.acquire(input.runId, signal, {
      serviceWorkers: op.settings.serviceWorkers,
    });
  } catch (err) {
    return failed(signal.aborted ? stopped() : err instanceof Error ? err.message : String(err));
  }
  // Cancel closes the context, which ends whatever the page is doing.
  const onAbort = () => {
    void deps.sessions.release(input.runId);
  };
  signal.addEventListener('abort', onAbort, { once: true });
  const show = () => deps.live?.setActivePage(input.runId, browser.activePage);
  show();

  try {
    const limit = deps.captures?.limitFor(input.runId);
    const recorder = NetworkRecorder.for(browser.context, limit ? { limit } : {});
    const mark = recorder.mark();
    const warnings = new Set<string>();
    const screenshots: BrowserScreenshot[] = [];
    let current: number | null = null;

    const perStep = deps.screenshotsPerStep ?? SCREENSHOTS_PER_STEP;
    const runLimit = `This run reached its limit of ${deps.screenshotsPerRun ?? SCREENSHOTS_PER_RUN} screenshots; later ones weren't taken.`;
    const capture = async (
      page: Page,
      shot: { name: string; kind: BrowserScreenshot['kind']; actionIndex: number | null },
      fullPage = false,
    ): Promise<number | undefined> => {
      if (screenshots.length >= perStep) {
        warnings.add(
          `This step reached its limit of ${perStep} screenshots; later ones weren't taken.`,
        );
        return undefined;
      }
      try {
        const jpeg = await page.screenshot({
          type: 'jpeg',
          quality: 70,
          fullPage,
          timeout: SCREENSHOT_TIMEOUT_MS,
        });
        const n = await deps.screenshots.add(input.runId, jpeg, {
          workspaceId: input.workspaceId,
          ...shot,
        });
        if (n === null) {
          warnings.add(runLimit);
          return undefined;
        }
        screenshots.push({ n, ...shot });
        return n;
      } catch {
        return undefined; // the page closed, or storing failed: the step goes on
      }
    };

    const run: BrowserRunState = {
      browser,
      waitUntil: op.settings.waitUntil,
      // A typed value whose secret isn't for this page fails the action rather than typing an
      // empty field that only fails later, somewhere less clear.
      resolveValue: (raw, pageUrl) => {
        const out = resolveBrowserValue(raw, pageUrl, secrets);
        if (out.withheld.length)
          throw new ActionFailed(
            withheldError(out.withheld, pageUrl, secrets.environmentName),
            false,
          );
        return out.value;
      },
      screenshot: ({ page, name, fullPage }) =>
        capture(
          page,
          { name: name ?? 'Screenshot', kind: 'named', actionIndex: current },
          fullPage,
        ),
    };

    let failureSnapshot: string | undefined;
    const outcome = await runActions(op.actions, run, {
      pacing: input.pacing ?? op.settings.pacing,
      timeoutMs: op.settings.timeoutMs ?? deps.timeoutMs,
      continueOnActionFailure: op.settings.continueOnActionFailure,
      highlight: op.settings.highlightActions,
      signal,
      prepare: (action, i) => {
        const missing = input.missing?.get(i);
        if (missing?.length) throw new ActionFailed(missingValueError(missing), false);
        const out = resolveActionSecrets(action, urlOf(browser.activePage), secrets);
        if (out.withheld.length && action.type === 'navigate')
          throw new ActionFailed(
            withheldError(out.withheld, out.target, secrets.environmentName),
            false,
          );
        if (out.withheld.length) warnings.add(withheldWarning(out.withheld, out.target));
        return out.action;
      },
      onStart: (i) => {
        current = i;
        show(); // a popup switch, or a closed popup, moved the run to another page
      },
      onFailure: async (i) => {
        const shot = await capture(browser.activePage, {
          name: `Action ${i + 1} failed`,
          kind: 'failure',
          actionIndex: i,
        });
        // The first failure's page is the one worth explaining.
        failureSnapshot ??= await captureFailureSnapshot(browser.activePage);
        return shot;
      },
      ...(op.settings.captureActionScreenshots
        ? {
            onPassed: (i: number) =>
              capture(browser.activePage, {
                name: `Action ${i + 1}`,
                kind: 'action',
                actionIndex: i,
              }),
          }
        : {}),
    });
    current = null;
    show();

    const cancelled = signal.aborted;
    let extracted: Record<string, string> = {};
    if (!cancelled) {
      await recorder.flush();
      const found = await runBrowserExtracts(op.extracts, run, recorder);
      extracted = found.values;
      for (const w of found.warnings) warnings.add(w);
      if (!outcome.error && op.settings.captureScreenshotOnSuccess) {
        await capture(
          browser.activePage,
          { name: 'Final', kind: 'final', actionIndex: null },
          true,
        );
      }
    }

    const log = recorder.since(mark);
    deps.captures?.add(
      input.runId,
      {
        action: {
          key: input.step?.id ?? 'browser',
          label: input.step?.name ?? 'Browser step',
          at: mark.at,
        },
        entries: log.network,
        secretValues: [...secrets.markers.values()].map((m) => m.value),
      },
      recorder.droppedApi,
    );
    const result: BrowserStepResult = {
      finalUrl: urlOf(browser.activePage),
      actions: outcome.log,
      network: op.settings.recordNetwork ? log.network.map((e) => keep(e, input.known)) : [],
      networkDropped: op.settings.recordNetwork ? log.dropped : 0,
      console: log.console,
      screenshots,
      ...(failureSnapshot !== undefined ? { failureSnapshot } : {}),
    };
    return {
      status: cancelled ? 'error' : outcome.error ? 'failed' : 'passed',
      error: cancelled ? stopped() : (outcome.error ?? null),
      result,
      extracted,
      warnings: [...warnings],
      durationMs: took(),
    };
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
