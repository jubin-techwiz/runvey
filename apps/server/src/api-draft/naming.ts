import type { HttpMethod } from '@runvey/contracts';

// Names a call "<Verb> <resource>": List customers, Get invoice, Create invoice, Send invoice, Log in.

const PREFIX_SEGMENT = /^(?:api|rest|v\d+(?:\.\d+)?)$/i;
const ID_SEGMENT =
  /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z]+_[A-Za-z0-9]{4,}|\{\{[^}]*\}\})$/i;
// A last path word that acts on the resource before it: POST /invoices/42/send → "Send invoice".
const ACTION_WORDS = new Set([
  'send',
  'approve',
  'cancel',
  'archive',
  'unarchive',
  'publish',
  'refund',
  'activate',
  'deactivate',
  'export',
  'import',
  'reset',
  'verify',
  'confirm',
  'submit',
  'close',
  'reopen',
  'sync',
  'retry',
]);

const words = (s: string) =>
  s
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .trim();
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const singular = (s: string): string =>
  /ies$/i.test(s) ? s.replace(/ies$/i, 'y') : /(?:ss|us|is)$/i.test(s) ? s : s.replace(/s$/i, '');

function segments(path: string): { all: string[]; literal: string[] } {
  const all = (path.replace(/^\{\{[^}]*\}\}/, '').split('?')[0] ?? '').split('/').filter(Boolean);
  return { all, literal: all.filter((s) => !PREFIX_SEGMENT.test(s) && !ID_SEGMENT.test(s)) };
}

// The resource a path is about: its last segment that is not a version prefix, an id or an action.
export function resourceOf(path: string): string {
  const { literal } = segments(path);
  const last = literal.at(-1);
  if (last && ACTION_WORDS.has(last.toLowerCase()) && literal.length > 1)
    return literal.at(-2) ?? '';
  return last ?? '';
}

export function nameCall(method: HttpMethod, path: string): string {
  const { all, literal } = segments(path);
  const last = literal.at(-1)?.toLowerCase() ?? '';
  const endsWithId = all.length > 0 && ID_SEGMENT.test(all.at(-1) ?? '');
  const resource = words(resourceOf(path));
  if (/^(?:login|signin|sign-in|log-in)$/.test(last)) return 'Log in';
  if (/^(?:logout|signout|sign-out|log-out)$/.test(last)) return 'Log out';
  if (!resource) return `${method} /`;
  if (ACTION_WORDS.has(last) && literal.length > 1) return `${capital(last)} ${singular(resource)}`;
  if (method === 'GET') return endsWithId ? `Get ${singular(resource)}` : `List ${resource}`;
  if (method === 'POST') return `Create ${singular(resource)}`;
  if (method === 'PUT' || method === 'PATCH') return `Update ${singular(resource)}`;
  if (method === 'DELETE') return `Delete ${singular(resource)}`;
  return `${method} ${resource}`;
}

// The name made unique within `taken` with a number: "List customers 2".
export function uniqueName(name: string, taken: Set<string>): string {
  let unique = name;
  for (let n = 2; taken.has(unique); n++) unique = `${name} ${n}`;
  taken.add(unique);
  return unique;
}
