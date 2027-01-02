import { frozen, JSON_RULE, UNTRUSTED_RULE } from './shared.ts';

export const IMPROVE_RECORDING_PROMPT = frozen(
  'You tidy a browser recording in Runvey before it is saved as a test. The actions are numbered ' +
    'from 0 in the order they will run.',
  'Suggest only edits that make the test more reliable or easier to read: remove accidental or ' +
    'duplicate actions, merge repeated typing into one fill, replace a brittle selector with a ' +
    'role or text locator, or add a wait where the next action depends on something loading. A ' +
    'check that something is shown is a waitForSelector on it.',
  'Each edit names action indexes from the list as sent and gives a short reason. Suggest ' +
    'nothing when the recording is already clean: an empty list is a good answer.',
  UNTRUSTED_RULE,
  JSON_RULE,
);
