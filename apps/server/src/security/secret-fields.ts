import { badRequest, HttpError } from '../errors.ts';
import { Keyring } from './encryption.ts';
import { isSensitiveName } from './redact.ts';

// Write-only credentials at the API boundary. Environment and source credentials are stored
// encrypted and never sent back to the browser: the API shows MASK instead. When the browser sends
// MASK back unchanged, the stored value is kept; a new value replaces it. {{references}} are not
// secrets and stay visible.

export const MASK = '***';

export type Variable = { name: string; value: string; secret: boolean };
type StrMap = Record<string, string>;

// {{apiKey}}, Bearer {{token}}, Basic {{user}}:{{pass}}: references, not literal secrets.
export function isTemplateOnly(v: string): boolean {
  return /^\s*((Bearer|Basic|Token)\s+)?(\{\{[^}]*\}\}[:\s]*)+\s*$/i.test(v);
}

// Marked secret, or named like one (the safety net for variables nobody marked).
export function isSecretVariable(v: Variable): boolean {
  if (v.value === '') return false;
  if (Keyring.isCiphertext(v.value)) return true;
  return (v.secret || isSensitiveName(v.name)) && !isTemplateOnly(v.value);
}

export function maskVariables(list: readonly Variable[]): Variable[] {
  return list.map((v) => (isSecretVariable(v) ? { ...v, value: MASK } : v));
}

// Headers whose values are routing or format hints, never credentials: the only ones shown.
const BENIGN_HEADER =
  /^(accept(-[a-z-]+)?|content-(type|language|encoding)|user-agent|cache-control|origin|referer|if-[a-z-]+|x-requested-with|x-tenant(-id)?|x-app(-id|-name|-version)?|x-request-id|x-correlation-id|x-client(-[a-z]+)?|x-api-version|api-version|x-env(ironment)?|x-site|x-locale|x-forwarded-[a-z-]+)$/i;

export function isBenignHeaderName(name: string): boolean {
  return BENIGN_HEADER.test(name) && !isSensitiveName(name);
}

// A header value is hidden unless the header is known to be harmless. Judging by "does the name
// look secret" misses credentials under names like X-Pwd, so for headers the default is to hide.
export function maskHeaderMap(m: StrMap): StrMap {
  return Object.fromEntries(
    Object.entries(m).map(([k, v]) => {
      const hide =
        v !== '' && !isTemplateOnly(v) && (Keyring.isCiphertext(v) || !isBenignHeaderName(k));
      return [k, hide ? MASK : v];
    }),
  );
}

function hiddenWithoutValue(label: string, name: string): HttpError {
  return badRequest(`${label} "${name}" is hidden and has no saved value. Enter its value again.`);
}

// Replaces every MASK in incoming with the stored value of the same variable. A literal MASK is
// never saved as a value. A hidden value stays hidden: turning "secret" off without entering the
// value again would otherwise let anyone who can edit read it back.
export function restoreVariables(
  incoming: readonly Variable[],
  stored: readonly Variable[],
): Variable[] {
  const byName = new Map(stored.map((v) => [v.name, v]));
  return incoming.map((v) => {
    if (v.value !== MASK) return v;
    const before = byName.get(v.name);
    if (!before) throw hiddenWithoutValue('Variable', v.name);
    return { ...v, value: before.value, secret: v.secret || before.secret };
  });
}

export function restoreHeaderMap(incoming: StrMap, stored: StrMap): StrMap {
  return Object.fromEntries(
    Object.entries(incoming).map(([k, v]) => {
      if (v !== MASK) return [k, v];
      if (!Object.hasOwn(stored, k) || typeof stored[k] !== 'string')
        throw hiddenWithoutValue('Header', k);
      return [k, stored[k]];
    }),
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Saved credentials are write-only to everyone in a shared workspace. Changing where a record sends
// requests (base URL, trusted hosts) while it keeps its hidden credentials would let a member send
// them to a host of their choice and read them there, so only workspace owners and admins may.
export function assertMayRedirectCredentials(
  role: string,
  holdsSecrets: boolean,
  stored: Record<string, unknown>,
  incoming: Record<string, unknown>,
  what: 'environment' | 'API source',
): void {
  if (role === 'owner' || role === 'admin' || !holdsSecrets) return;
  const changed = Object.entries(incoming).some(([key, value]) => !same(stored[key], value));
  if (changed) {
    throw new HttpError(
      403,
      'FORBIDDEN',
      `This ${what} holds saved credentials. Only an admin of this workspace can change where it sends them, or remove its credentials first.`,
    );
  }
}
