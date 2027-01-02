import type { Page } from 'playwright-core';
import { bound, SNAPSHOT_BYTES } from '../ai/bounds.ts';
import { REDACTED } from '../security/redact.ts';

const TIMEOUT_MS = 2_000;

// The page's accessibility snapshot (roles, names, text) when an action fails: what the AI reads
// to explain the failure or suggest a selector. Capped at 24 KB; undefined if it can't be taken in
// 2 s. It never fails the step.
export async function captureFailureSnapshot(page: Page): Promise<string | undefined> {
  try {
    const text = await page.locator('body').ariaSnapshot({ timeout: TIMEOUT_MS });
    return bound(text, SNAPSHOT_BYTES);
  } catch {
    return undefined;
  }
}

// What someone typed into a form field is not kept: "- textbox "Email": ada@…" keeps its role and
// name, and the value reads [REDACTED].
const FORM_FIELD =
  /^(\s*- (?:textbox|searchbox|combobox|spinbutton)\b[^:\n]*?(?:"[^"\n]*")?[^:\n]*): .+$/gm;

export function maskFormValues(snapshot: string): string {
  return snapshot.replace(FORM_FIELD, `$1: ${REDACTED}`);
}
