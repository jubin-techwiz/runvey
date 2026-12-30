import type { Extract } from '@runvey/contracts';
import { asText, jsonFirst } from './jsonpath.ts';

export type Extracted = { values: Record<string, string>; warnings: string[] };

// Reads variables out of a parsed response body: the first match of each path, as text (objects
// as JSON). A path that finds nothing leaves its variable unset and adds a warning.
// Values are gathered in a Map and turned into an object with Object.fromEntries, which defines
// own properties, so a variable named like a built-in (`__proto__`) stays an ordinary value.
export function runExtracts(body: unknown, extracts: Extract[]): Extracted {
  const values = new Map<string, string>();
  const warnings: string[] = [];
  for (const { variable, jsonPath } of extracts) {
    const first = jsonFirst(body, jsonPath);
    if (first === undefined) warnings.push(`Extract ${variable} found nothing at ${jsonPath}.`);
    else values.set(variable, asText(first));
  }
  return { values: Object.fromEntries(values), warnings };
}
