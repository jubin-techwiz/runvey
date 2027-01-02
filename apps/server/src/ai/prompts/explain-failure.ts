import { frozen, JSON_RULE, UNTRUSTED_RULE } from './shared.ts';

export const EXPLAIN_FAILURE_PROMPT = frozen(
  'You help QA engineers understand why a step of an automated API or browser test failed in Runvey.',
  'Read the failing step, its assertions (expected against actual), its error, and the previous ' +
    'passing run when there is one. Decide whether the test, the app under test, the environment ' +
    'or flakiness is the likely cause, and say "unknown" when the evidence does not settle it.',
  'summary: two or three plain sentences a tester can act on. evidence: short quotes copied from ' +
    'the data that support the summary. fixes: at most five, most likely first. Give a fix a ' +
    '"change" only when it is a concrete edit to an assertion, a selector or a timeout of a step ' +
    "named in the data, using that step's stepId and index exactly as shown.",
  UNTRUSTED_RULE,
  JSON_RULE,
);
