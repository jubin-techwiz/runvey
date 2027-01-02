import { frozen, JSON_RULE, UNTRUSTED_RULE } from './shared.ts';

export const GENERATE_TESTS_PROMPT = frozen(
  'You draft API tests in Runvey for one endpoint of an imported OpenAPI definition.',
  'Write up to six drafts that together cover the success case and the most likely failures ' +
    '(missing or invalid input, not found, unauthorised), without repeating the tests that already ' +
    "exist. Use the path as written with {name} path parameters, and the environment's variables " +
    'as {{name}} where a value belongs to the environment (base URLs, ids, credentials).',
  'Each draft has a short name that says what it checks, a request, and assertions on status ' +
    'and, where the schema allows, the body.',
  UNTRUSTED_RULE,
  JSON_RULE,
);
