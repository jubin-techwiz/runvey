import type { BrowserStepResult, RunStep } from '@runvey/contracts';
import { maskFormValues } from '../browser/failure-snapshot.ts';
import type { KnownSecrets } from '../security/known-secrets.ts';
import { isSensitiveName, REDACTED } from '../security/redact.ts';
import { toCurl } from './curl.ts';

export const HIDDEN_DETAILS = 'Details were hidden because they could not be checked for secrets.';

const redactByName = (headers: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k, isSensitiveName(k) && v !== '' ? REDACTED : v]),
  );

// A browser step's network log: credential headers by name, as for requests (values were scrubbed
// with the rest of the step). Cookie values are never recorded.
function maskBrowser(result: BrowserStepResult): BrowserStepResult {
  return {
    ...result,
    network: result.network.map((e) => ({
      ...e,
      ...(e.requestHeaders ? { requestHeaders: redactByName(e.requestHeaders) } : {}),
      ...(e.responseHeaders ? { responseHeaders: redactByName(e.responseHeaders) } : {}),
    })),
    ...(result.failureSnapshot !== undefined
      ? { failureSnapshot: maskFormValues(result.failureSnapshot) }
      : {}),
  };
}

function maskOne(step: RunStep, known: KnownSecrets): RunStep {
  const scrubbed = known.mask(step);
  const request = scrubbed.request
    ? { ...scrubbed.request, headers: redactByName(scrubbed.request.headers) }
    : null;
  const response = scrubbed.response
    ? { ...scrubbed.response, headers: redactByName(scrubbed.response.headers) }
    : null;
  return {
    ...scrubbed,
    request,
    response,
    // Rebuilt from the masked request, so it can't hold what the request no longer shows.
    curl: request ? toCurl(request) : null,
    browser: scrubbed.browser ? maskBrowser(scrubbed.browser) : null,
    extracted: Object.fromEntries(
      Object.entries(scrubbed.extracted).map(([k, v]) => [k, isSensitiveName(k) ? REDACTED : v]),
    ),
    children: scrubbed.children.map((c) => maskOne(c, known)),
  };
}

// What a run may store or stream about a step: credential headers read [REDACTED] and every
// secret value the run used is scrubbed everywhere. If that can't be done, only the step's name,
// status and timing are kept (fail closed).
export function maskStep(step: RunStep, known: KnownSecrets): RunStep {
  try {
    return maskOne(step, known);
  } catch {
    return {
      index: step.index,
      stepId: step.stepId,
      ...(step.apiId ? { apiId: step.apiId } : {}),
      name: step.name,
      type: step.type,
      status: step.status,
      disabled: step.disabled,
      durationMs: step.durationMs,
      request: null,
      response: null,
      assertions: [],
      extracted: {},
      warnings: [],
      error: HIDDEN_DETAILS,
      curl: null,
      poll: null,
      browser: null,
      children: [],
    };
  }
}
