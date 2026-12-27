import type { Assertion, AssertionResult } from '@runvey/contracts';
import { userRegex } from '../security/regex-safety.ts';
import { asText, jsonQuery, parseJsonBody } from './jsonpath.ts';

export type CheckedResponse = { status: number; body: string };

const DISPLAY_CHARS = 500;
const forDisplay = (text: string) =>
  text.length > DISPLAY_CHARS ? `${text.slice(0, DISPLAY_CHARS)}…` : text;

function nameOf(a: Assertion): string {
  if (a.name) return a.name;
  switch (a.type) {
    case 'status':
      return `status ${a.op} ${a.expected}`;
    case 'contains':
      return `body contains "${a.expected}"`;
    case 'jsonpath':
      if (a.op === 'exists') return `${a.jsonPath} exists`;
      if (a.op === 'matches') return `${a.jsonPath} matches /${a.expected}/`;
      return `${a.jsonPath} ${a.op} ${a.expected}`;
  }
}

type Outcome = Omit<AssertionResult, 'name'>;

function check(a: Assertion, res: CheckedResponse, json: () => unknown): Outcome {
  switch (a.type) {
    case 'status': {
      const expected = String(a.expected);
      const actual = String(res.status);
      // Any op other than notEquals means equals, as Stitch did.
      const passed = a.op === 'notEquals' ? actual !== expected : actual === expected;
      return passed
        ? { passed, expected, actual }
        : { passed, expected, actual, detail: `expected ${expected}, got ${actual}` };
    }
    case 'contains': {
      const passed = res.body.includes(a.expected);
      return passed
        ? { passed, expected: a.expected }
        : { passed, expected: a.expected, detail: `did not contain "${a.expected}"` };
    }
    case 'jsonpath': {
      const found = jsonQuery(json(), a.jsonPath);
      const first = found[0];
      const shown = first === undefined ? {} : { actual: forDisplay(asText(first)) };
      const expected = a.expected === undefined ? {} : { expected: a.expected };
      const verdict = (passed: boolean, detail: string): Outcome =>
        passed ? { passed, ...expected, ...shown } : { passed, ...expected, ...shown, detail };
      switch (a.op) {
        case 'exists':
          return verdict(first !== undefined, `no match at ${a.jsonPath}`);
        case 'equals':
          return verdict(
            String(first) === String(a.expected),
            `expected ${a.expected}, got ${JSON.stringify(first)}`,
          );
        case 'notEquals':
          return verdict(String(first) !== String(a.expected), `value ${a.expected} matched`);
        case 'matches': {
          const text = String(first ?? '');
          return verdict(
            userRegex(String(a.expected ?? '')).test(text),
            `value "${forDisplay(text)}" did not match /${a.expected}/`,
          );
        }
        default:
          return { passed: false, detail: 'unknown assertion type' };
      }
    }
    default:
      return { passed: false, detail: 'unknown assertion type' };
  }
}

// Checks one response against a step's assertions. `expected` is compared literally: {{x}} is not
// filled. A null response (the request never got one) fails every assertion.
export function evaluateAssertions(
  response: CheckedResponse | null,
  assertions: Assertion[],
): AssertionResult[] {
  let parsed: { value: unknown } | undefined;
  const json = () => {
    parsed ??= { value: response ? parseJsonBody(response.body) : undefined };
    return parsed.value;
  };
  return assertions.map((a) => {
    const name = nameOf(a);
    if (!response) return { name, passed: false, detail: 'no response' };
    try {
      return { name, ...check(a, response, json) };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { name, passed: false, detail: `assertion error: ${message}` };
    }
  });
}
