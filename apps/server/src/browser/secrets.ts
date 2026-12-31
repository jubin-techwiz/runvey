import type { BrowserAction } from '@runvey/contracts';
import { applySecretMarkers, type SecretMarkers } from '../security/secret-interpolation.ts';

// Secret variables reach a browser step as markers (ADR-0007) and become real values only on the
// environment's own hosts:
// - a value typed into a page (fill, type, select) is checked against the address of the document
//   the field is in, so a page that redirected elsewhere, or a card form in another site's
//   iframe, gets an empty field;
// - any other field (a navigate URL, a selector, an expression) is checked against the page the
//   action acts on: a navigate's own URL, otherwise the active page.

export type BrowserSecrets = {
  markers: SecretMarkers;
  // The run's environment, named in a withheld secret's message.
  environmentName?: string | undefined;
  // undefined: nothing is bound (no environment); []: an environment with no host.
  credentialHosts: readonly string[] | undefined;
};

const MARKER = /\uE000S\d+\uE001/g;

const hasMarkers = (text: string, secrets: BrowserSecrets) =>
  secrets.markers.size > 0 && [...secrets.markers.keys()].some((m) => text.includes(m));

export function hostOf(url: string): string {
  const clean = url.replace(MARKER, '');
  try {
    return new URL(clean).host || clean;
  } catch {
    return clean || 'this page';
  }
}

export function withheldWarning(names: readonly string[], url: string): string {
  const list = names.map((n) => `{{${n}}}`).join(', ');
  return `${list} ${names.length === 1 ? 'was' : 'were'} not used: ${hostOf(url)} is not one of this environment's hosts.`;
}

const listOf = (names: readonly string[]) => names.map((n) => `{{${n}}}`).join(', ');

// Why an action failed before it acted: a variable it uses has no value.
export function missingValueError(names: readonly string[]): string {
  return names.length === 1
    ? `${listOf(names)} has no value. Define it in the environment or in the workflow's variables.`
    : `${listOf(names)} have no value. Define them in the environment or in the workflow's variables.`;
}

// Why an action failed before it acted: its secret isn't for the page's host.
export function withheldError(
  names: readonly string[],
  url: string,
  environmentName: string | undefined,
): string {
  const env = environmentName ? `${environmentName}'s` : "this environment's";
  return `${listOf(names)} wasn't typed: ${hostOf(url)} isn't one of ${env} hosts. Add it under Trusted hosts.`;
}

// The value to type into a page at pageUrl: the secrets' real values on a trusted host, otherwise
// an empty field and the names that were withheld.
export function resolveBrowserValue(
  raw: string,
  pageUrl: string,
  secrets: BrowserSecrets,
): { value: string; withheld: string[] } {
  if (!hasMarkers(raw, secrets)) return { value: raw, withheld: [] };
  const out = applySecretMarkers({ url: pageUrl, value: raw }, secrets.markers, {
    credentialHosts: secrets.credentialHosts,
  });
  return out.withheld.length > 0
    ? { value: '', withheld: out.withheld }
    : { value: out.request.value, withheld: [] };
}

// Every field but a typed value (resolveBrowserValue does those, against the field's document).
export function resolveActionSecrets(
  action: BrowserAction,
  activeUrl: string,
  secrets: BrowserSecrets,
): { action: BrowserAction; withheld: string[]; target: string } {
  const target = action.type === 'navigate' ? action.url : activeUrl;
  const { value, ...rest } = action as BrowserAction & { value?: string };
  if (!hasMarkers(JSON.stringify(rest), secrets)) return { action, withheld: [], target };
  const out = applySecretMarkers({ url: target, fields: rest }, secrets.markers, {
    credentialHosts: secrets.credentialHosts,
  });
  const resolved = (
    value === undefined ? out.request.fields : { ...out.request.fields, value }
  ) as BrowserAction;
  return { action: resolved, withheld: out.withheld, target };
}
