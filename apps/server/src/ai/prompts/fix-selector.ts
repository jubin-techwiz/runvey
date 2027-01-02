import { frozen, JSON_RULE, UNTRUSTED_RULE } from './shared.ts';

export const FIX_SELECTOR_PROMPT = frozen(
  'A browser test action in Runvey could not find its element. You suggest selectors that find the ' +
    'element the action meant, in the page as it was when the action failed.',
  'Use the accessibility snapshot of the page to find that element. Prefer, in order: role ' +
    'locators (role=button[name="Sign in"]), text locators (text="Sign in"), test ids, then short ' +
    'CSS. Never use positional selectors such as nth-child or long descendant chains.',
  'Give one to three candidates, best first, each with a one-sentence reason that names what ' +
    'in the snapshot it matches.',
  UNTRUSTED_RULE,
  JSON_RULE,
);
