import type { ApiDraft, ApiDraftCall, ApiDraftVariable, ApiDraftWarning } from '@runvey/contracts';

// An API workflow draft under review, as a pure reducer (no React). The person reorders, removes,
// ticks, edits and restores calls, and picks hosts. Nothing is ever blocked: a call whose value
// no longer comes from an earlier call is kept, warned about, and the value is asked for as a
// secret. The draft holds no secret's value; values typed for a preview live elsewhere.

export type DraftState = {
  original: ApiDraft;
  calls: ApiDraftCall[];
  // Origins whose calls are kept.
  hostsSelected: string[];
  dirty: boolean;
};

export type DraftAction =
  | { type: 'move'; id: string; to: number }
  | { type: 'remove'; id: string }
  | { type: 'toggle'; id: string }
  | { type: 'edit'; id: string; patch: Partial<Omit<ApiDraftCall, 'id'>> }
  | { type: 'restore'; id: string }
  | { type: 'selectHost'; origin: string; selected: boolean }
  | { type: 'reset' };

export function initDraft(draft: ApiDraft): DraftState {
  return {
    original: draft,
    calls: draft.calls.map((c) => ({ ...c })),
    hostsSelected: draft.hosts.filter((h) => h.selected).map((h) => h.origin),
    dirty: false,
  };
}

export const selectedCalls = (s: DraftState) => s.calls.filter((c) => c.include);

const REF = /\{\{\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}/g;

// The variables a call uses, in its path, query, headers and body.
export function refsOf(c: ApiDraftCall): Set<string> {
  const text = [
    c.path,
    ...Object.values(c.queryParams),
    ...Object.values(c.headers),
    c.body === undefined ? '' : typeof c.body === 'string' ? c.body : JSON.stringify(c.body),
  ].join('\n');
  return new Set([...text.matchAll(REF)].map((m) => m[1] as string));
}

const provides = (c: ApiDraftCall, name: string) => c.extracts.some((e) => e.variable === name);

const hostVariables = (s: DraftState) =>
  new Set(s.original.hosts.flatMap((h) => (h.variable ? [h.variable] : [])));

// Which call a value came from: one in the list now, else the one it was recorded with.
function providerOf(s: DraftState, name: string): ApiDraftCall | undefined {
  return s.calls.find((c) => provides(c, name)) ?? s.original.calls.find((c) => provides(c, name));
}

type Missing = { call: ApiDraftCall; values: { name: string; from: ApiDraftCall }[] };

function missingProviders(s: DraftState): Missing[] {
  const own = new Set(s.original.variables.map((v) => v.name));
  const hosts = hostVariables(s);
  const out: Missing[] = [];
  const before: ApiDraftCall[] = [];
  for (const c of selectedCalls(s)) {
    const values: Missing['values'] = [];
    for (const name of refsOf(c)) {
      if (name === 'baseUrl' || hosts.has(name) || own.has(name)) continue;
      if (before.some((b) => provides(b, name))) continue;
      const from = providerOf(s, name);
      // A value no call provides comes from the environment.
      if (from && from.id !== c.id) values.push({ name, from });
    }
    if (values.length > 0) out.push({ call: c, values });
    before.push(c);
  }
  return out;
}

const listOf = (parts: string[]) =>
  parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;

// A warning on each kept call that uses a value no earlier kept call provides.
export function dependencyWarnings(s: DraftState): ApiDraftWarning[] {
  return missingProviders(s).map(({ call, values }) => ({
    code: 'missing-provider',
    message: `“${call.name}” uses ${listOf(
      values.map((v) => `{{${v.name}}} from “${v.from.name}”`),
    )}, which ${values.length === 1 ? "doesn't" : "don't"} run before it. Put ${
      values.length === 1 ? 'that call' : 'those calls'
    } back before it, or give the ${values.length === 1 ? 'value' : 'values'} as a secret.`,
    callIds: [call.id],
  }));
}

// The variables the draft needs now: its secrets still in use, a base URL for each extra host
// kept, and an empty secret for each value that no earlier call provides any more.
export function variablesOf(s: DraftState): ApiDraftVariable[] {
  const used = new Set(selectedCalls(s).flatMap((c) => [...refsOf(c)]));
  const hosts = hostVariables(s);
  const out: ApiDraftVariable[] = [];
  for (const v of s.original.variables) {
    if (hosts.has(v.name)) continue;
    if (v.secret && !used.has(v.name)) continue;
    out.push(v.secret ? { ...v, value: '' } : v);
  }
  for (const h of s.original.hosts)
    if (h.variable && s.hostsSelected.includes(h.origin))
      out.push({ name: h.variable, value: h.origin, secret: false });
  for (const m of missingProviders(s))
    for (const { name } of m.values)
      if (!out.some((v) => v.name === name)) out.push({ name, value: '', secret: true });
  return out;
}

// The draft as the server takes it back, for a preview or to create the workflow.
export function draftForServer(s: DraftState): ApiDraft {
  return {
    ...s.original,
    hosts: s.original.hosts.map((h) => ({ ...h, selected: s.hostsSelected.includes(h.origin) })),
    calls: s.calls,
    variables: variablesOf(s),
    warnings: [
      ...s.original.warnings.filter(
        (w) => w.code !== 'missing-provider' && w.code !== 'host-not-trusted',
      ),
      ...dependencyWarnings(s),
    ],
  };
}

const update = (s: DraftState, id: string, f: (c: ApiDraftCall) => ApiDraftCall): DraftState =>
  s.calls.some((c) => c.id === id)
    ? { ...s, calls: s.calls.map((c) => (c.id === id ? f(c) : c)), dirty: true }
    : s;

const shown = (c: ApiDraftCall): ApiDraftCall => {
  const { hiddenReason: _hidden, ...rest } = c;
  return { ...rest, include: true };
};

export function reduceDraft(s: DraftState, a: DraftAction): DraftState {
  switch (a.type) {
    case 'move': {
      const from = s.calls.findIndex((c) => c.id === a.id);
      if (from === -1) return s;
      const calls = [...s.calls];
      const [moved] = calls.splice(from, 1);
      if (!moved) return s;
      calls.splice(Math.max(0, Math.min(a.to, calls.length)), 0, moved);
      return { ...s, calls, dirty: true };
    }
    case 'remove':
      return s.calls.some((c) => c.id === a.id)
        ? { ...s, calls: s.calls.filter((c) => c.id !== a.id), dirty: true }
        : s;
    case 'toggle':
      return update(s, a.id, (c) => (c.include ? { ...c, include: false } : shown(c)));
    case 'edit': {
      const { id: _id, ...patch } = a.patch as Partial<ApiDraftCall>;
      return update(s, a.id, (c) => ({ ...c, ...patch }));
    }
    case 'restore': {
      const call = s.calls.find((c) => c.id === a.id);
      if (!call) return s;
      const next = update(s, a.id, shown);
      return next.hostsSelected.includes(call.host)
        ? next
        : { ...next, hostsSelected: [...next.hostsSelected, call.host] };
    }
    case 'selectHost': {
      const hostsSelected = a.selected
        ? [...new Set([...s.hostsSelected, a.origin])]
        : s.hostsSelected.filter((o) => o !== a.origin);
      const calls = s.calls.map((c) => {
        if (c.host !== a.origin) return c;
        if (a.selected) return c.hiddenReason === 'other-host' ? shown(c) : c;
        return { ...c, include: false, hiddenReason: 'other-host' as const };
      });
      return { ...s, hostsSelected, calls, dirty: true };
    }
    case 'reset':
      return initDraft(s.original);
  }
}

// ---- hosts the environment sends its secrets and default headers to

type HostPattern = { hostname: string; port: string | null; wildcard: boolean };
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//;

// Retyped from the server's credential-hosts rules, so the warning matches what a run does.
function parsePattern(raw: string): HostPattern | null {
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  const wildcard = text.startsWith('*.');
  const candidate = wildcard ? text.slice(2) : text;
  try {
    const fullUrl = HAS_SCHEME.test(candidate);
    const u = new URL(fullUrl ? candidate : `http://${candidate}`);
    const explicitPort = fullUrl || /:\d+(\/|$)/.test(candidate);
    const port = explicitPort
      ? u.port || (u.protocol === 'https:' ? '443' : u.protocol === 'http:' ? '80' : '')
      : null;
    return { hostname: u.hostname, port: port || null, wildcard };
  } catch {
    return null;
  }
}

export type HostEnvironment = { name: string; baseUrl: string; trustedHosts: readonly string[] };

export function isHostTrusted(origin: string, env: HostEnvironment): boolean {
  let target: { hostname: string; port: string };
  try {
    const u = new URL(origin);
    target = {
      hostname: u.hostname.toLowerCase(),
      port: u.port || (u.protocol === 'https:' ? '443' : '80'),
    };
  } catch {
    return false;
  }
  return [env.baseUrl, ...env.trustedHosts].some((raw) => {
    const p = parsePattern(raw);
    if (!p) return false;
    const nameOk = p.wildcard
      ? target.hostname.endsWith(`.${p.hostname}`)
      : target.hostname === p.hostname;
    return nameOk && (p.port === null || p.port === target.port);
  });
}

// An extra host kept that the environment won't send its secrets to.
export function hostTrustWarnings(s: DraftState, env: HostEnvironment | null): ApiDraftWarning[] {
  if (!env) return [];
  return s.original.hosts
    .filter(
      (h) => h.variable && s.hostsSelected.includes(h.origin) && !isHostTrusted(h.origin, env),
    )
    .map((h) => ({
      code: 'host-not-trusted' as const,
      message: `${h.origin} is not one of ${env.name}'s hosts, so its secrets and default headers aren't sent there. If they should be, add it under Trusted hosts in the environment.`,
      callIds: selectedCalls(s)
        .filter((c) => c.host === h.origin)
        .map((c) => c.id),
    }));
}

// Where a call is really sent: the primary host goes to the environment's base URL, an extra
// host to its own origin.
export function destinationOf(
  call: ApiDraftCall,
  hosts: ApiDraft['hosts'],
  env: Pick<HostEnvironment, 'name' | 'baseUrl'> | null,
): string {
  const host = hosts.find((h) => h.origin === call.host);
  if (host?.variable) return call.host;
  return env ? `${env.name} (${env.baseUrl})` : call.host;
}
