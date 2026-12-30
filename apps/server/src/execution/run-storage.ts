import type { RunStep } from '@runvey/contracts';

// The most step data one run stores (RUNVEY_RUN_MAX_STORED_MB). Steps are counted as stored, in
// order; once a step would pass the limit, it and every later step are stored without request and
// response bodies (sizes and everything else stay), with a warning saying so.

const MB = 1024 * 1024;

export const storageLimitWarning = (bytes: number) =>
  `This run reached its storage limit of ${Math.round(bytes / MB)} MB; later steps are stored without bodies.`;

function withoutBodies(step: RunStep): RunStep {
  const out: RunStep = { ...step };
  if (step.request?.body !== undefined) out.request = { ...step.request, body: '' };
  if (step.response && step.response.body !== '')
    out.response = { ...step.response, body: '', truncated: true };
  if (step.children) out.children = step.children.map(withoutBodies);
  return out;
}

export type StorageLimit = { fit(step: RunStep): RunStep };

export function storageLimit(maxBytes: number): StorageLimit {
  let used = 0;
  let full = false;
  return {
    fit(step) {
      if (!full) {
        const size = Buffer.byteLength(JSON.stringify(step));
        if (used + size <= maxBytes) {
          used += size;
          return step;
        }
        full = true;
      }
      const warning = storageLimitWarning(maxBytes);
      const bare = withoutBodies(step);
      return { ...bare, warnings: [...bare.warnings, warning] };
    },
  };
}
