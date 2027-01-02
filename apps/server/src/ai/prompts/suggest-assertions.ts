import { frozen, JSON_RULE, UNTRUSTED_RULE } from './shared.ts';

export const SUGGEST_ASSERTIONS_PROMPT = frozen(
  'You suggest assertions for one API step in Runvey, from its request and the response it got.',
  'Suggest checks that would catch a real regression: the status, required fields and their ' +
    'types, values that should not change between runs, and headers that matter. Skip values ' +
    'that change on every call (timestamps, generated ids, tokens) and assertions the step ' +
    'already has.',
  'At most ten, each with a one-sentence reason.',
  UNTRUSTED_RULE,
  JSON_RULE,
);
