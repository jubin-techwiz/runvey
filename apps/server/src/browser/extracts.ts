import type { BrowserExtract } from '@runvey/contracts';
import { asText, jsonFirst, parseJsonBody } from '../execution/jsonpath.ts';
import { userRegex } from '../security/regex-safety.ts';
import type { BrowserRunState } from './actions.ts';
import type { NetworkRecorder } from './network-recorder.ts';
import { resolveTarget } from './targets.ts';

// Reads variables out of the browser after a step's actions, as in Stitch: a response the page
// received, a cookie, local or session storage, a page's address, or an element. One that finds
// nothing leaves its variable unset and adds a warning; values are text (objects as JSON).

const DOM_TIMEOUT_MS = 5000;

type Found = { value: string } | { missing: string };

async function extractOne(
  ex: BrowserExtract,
  run: BrowserRunState,
  recorder: NetworkRecorder,
): Promise<Found> {
  switch (ex.source) {
    case 'response': {
      const hit = recorder.latest(ex.urlContains);
      if (!hit) return { missing: `found no response with "${ex.urlContains}" in its address` };
      const from = ex.from ?? 'body';
      if (from === 'status') return { value: String(hit.status ?? '') };
      if (from === 'headers') return { value: asText(hit.responseHeaders ?? {}) };
      const body = hit.responseBody ?? '';
      if (!ex.jsonPath) return { value: body };
      const value = jsonFirst(parseJsonBody(body), ex.jsonPath);
      return value === undefined
        ? { missing: `found nothing at ${ex.jsonPath}` }
        : { value: asText(value) };
    }
    case 'cookie': {
      const cookie = (await run.browser.context.cookies()).find((c) => c.name === ex.cookieName);
      return cookie ? { value: cookie.value } : { missing: `found no cookie ${ex.cookieName}` };
    }
    case 'localStorage':
    case 'sessionStorage': {
      const store = ex.source;
      const value = await run.browser.activePage.evaluate(
        ([kind, key]) =>
          (globalThis as unknown as Record<string, { getItem(k: string): string | null }>)[
            kind
          ]?.getItem(key) ?? null,
        [store, ex.key] as const,
      );
      return value === null ? { missing: `found no ${store} item ${ex.key}` } : { value };
    }
    case 'url': {
      // Every open page, newest first, so a sign-in popup's callback address is found too.
      const urls = [...run.browser.pages].reverse().map((p) => p.url());
      if (!ex.regex) return { value: run.browser.activePage.url() };
      const re = userRegex(ex.regex);
      for (const url of urls) {
        const m = re.exec(url);
        if (m) return { value: m[1] ?? m[0] };
      }
      return { missing: `found no page address matching ${ex.regex}` };
    }
    case 'dom': {
      const el = resolveTarget(run, ex.target).locator(ex.selector).first();
      const opts = { timeout: DOM_TIMEOUT_MS };
      if (ex.attribute) {
        const value = await el.getAttribute(ex.attribute, opts);
        return value === null
          ? { missing: `found no ${ex.attribute} attribute on "${ex.selector}"` }
          : { value };
      }
      if (ex.from === 'value') return { value: await el.inputValue(opts) };
      return { value: ((await el.textContent(opts)) ?? '').trim() };
    }
  }
}

export async function runBrowserExtracts(
  extracts: readonly BrowserExtract[],
  run: BrowserRunState,
  recorder: NetworkRecorder,
): Promise<{ values: Record<string, string>; warnings: string[] }> {
  const values: Record<string, string> = {};
  const warnings: string[] = [];
  for (const ex of extracts) {
    try {
      const found = await extractOne(ex, run, recorder);
      if ('value' in found) values[ex.variable] = found.value;
      else warnings.push(`Extract ${ex.variable} ${found.missing}.`);
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).split('\n')[0];
      warnings.push(`Extract ${ex.variable} failed: ${message}`);
    }
  }
  return { values, warnings };
}
