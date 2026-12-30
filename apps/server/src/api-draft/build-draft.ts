import {
  type ApiDraft,
  type ApiDraftCall,
  type ApiDraftVariable,
  type ApiDraftWarning,
  type BrowserNetworkEntry,
  type HttpMethod,
  HttpMethod as HttpMethods,
  MAX_DRAFT_CALLS,
} from '@runvey/contracts';
import { assertionsFor } from './assertions.ts';
import { Chain } from './chaining.ts';
import { classifyEntry } from './filter.ts';
import { detectHosts } from './hosts.ts';
import { nameCall, resourceOf, uniqueName } from './naming.ts';
import { createSecretNames, scrubPathSegments, shapeRequest } from './secrets.ts';

// The API calls behind a browser flow, shaped for review: filtered (the rest listed as hidden with
// a reason), grouped by the action that caused them, named, credentials turned into empty secret
// variables, values chained from response to request, and checks from what was recorded. Pure:
// nothing is stored, and the result never holds a secret's value. Ported from Stitch (ADR-0012).

// A recorded action or a browser step that calls are grouped under. `at` is epoch milliseconds.
export type CaptureAction = { key: string; label: string; at: number };

export type BuildDraftInput = {
  source: ApiDraft['source'];
  sourceName?: string;
  entries: BrowserNetworkEntry[];
  actions: CaptureAction[];
  // What the person typed into the page (a recording).
  typedValues: string[];
  // Secret values the run used (a capture). Like typed values, they become secret variables
  // wherever they appear, even inside longer text.
  secrets: string[];
  // A stored run's log (masked, cut): no chaining, status checks only.
  reducedQuality?: boolean;
  // The capture lost calls, so early ones may be missing.
  truncated?: boolean;
};

const PAGE_LOAD = { key: 'page-load', label: 'Page load' };
const NOTHING_KNOWN = new Map<string, string>();

const parseBody = (body: string | undefined): unknown => {
  const t = body?.trim() ?? '';
  if (!/^[[{]/.test(t)) return undefined;
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
};

const methodOf = (m: string): HttpMethod | undefined => {
  const parsed = HttpMethods.safeParse(m.toUpperCase());
  return parsed.success ? parsed.data : undefined;
};

export function buildDraft(input: BuildDraftInput): ApiDraft {
  const reduced = input.reducedQuality === true;
  const entries = [...input.entries].sort((a, b) => a.startedAt - b.startedAt);
  const actions = [...input.actions].sort((a, b) => a.at - b.at);
  const secretValues = [...input.typedValues, ...input.secrets];
  const hosts = detectHosts(entries);
  const names = createSecretNames();
  const chain = new Chain(names, reduced);
  const seen = new Set<string>();
  const calls: ApiDraftCall[] = [];
  // Cookies an earlier call set: only those are a session the person has to supply.
  const sessionCookies = new Set<string>();
  let cut = false;

  for (const e of entries) {
    const verdict = classifyEntry(e, seen);
    // Pages, scripts, images and fonts the browser labelled as such are never API calls.
    if (verdict.hiddenReason === 'non-http' || (verdict.hiddenReason === 'asset' && e.resourceType))
      continue;
    const method = methodOf(e.method);
    let url: URL;
    try {
      url = new URL(e.url);
    } catch {
      continue;
    }
    if (!method) continue;
    if (calls.length >= MAX_DRAFT_CALLS) {
      cut = true;
      break;
    }

    const host = hosts.find((h) => h.origin === url.origin);
    const hiddenReason = verdict.hiddenReason ?? (host?.selected ? undefined : 'other-host');
    // Values chain between every real API call whether or not its host is selected yet, so
    // selecting a host later gives a working draft.
    const status = e.status ?? 0;
    const chains = verdict.keep && status > 0 && status < 400;
    const shaped = shapeRequest(e, names, chains ? chain : NOTHING_KNOWN, {
      secretValues,
      sessionCookies,
    });
    for (const n of e.cookies?.set ?? []) sessionCookies.add(n);
    const scrubbed = scrubPathSegments(url.pathname.split('/'), names, secretValues);
    const segments = scrubbed.segments.map((s) => {
      const variable = chains && s ? chain.get(s) : undefined;
      return variable ? `{{${variable}}}` : s;
    });
    const plainPath = segments.join('/');
    const failed = status === 0 || status >= 400;
    const include = !hiddenReason && !failed && !shaped.unselect;
    const note = hiddenReason
      ? undefined
      : status === 0
        ? 'Had no response when it was recorded.'
        : failed
          ? `Returned ${status} when it was recorded.`
          : shaped.unselect;
    const action = actions.findLast((a) => a.at <= e.startedAt);
    const call: ApiDraftCall = {
      id: `c${calls.length + 1}`,
      group: action ? { key: action.key, label: action.label } : PAGE_LOAD,
      include,
      ...(hiddenReason ? { hiddenReason } : {}),
      ...(note ? { note } : {}),
      name: nameCall(method, plainPath),
      method,
      host: url.origin,
      path: `${host?.variable ? `{{${host.variable}}}` : ''}${plainPath}`,
      queryParams: shaped.queryParams,
      headers: shaped.headers,
      ...(shaped.body !== undefined ? { body: shaped.body } : {}),
      ...(status ? { recordedStatus: status } : {}),
      extracts: [],
      assertions: assertionsFor(status || 200, parseBody(e.responseBody), reduced),
      secretRefs: [...new Set([...shaped.secretRefs, ...scrubbed.secretRefs])],
      dependsOn: chain.takeUsedProviders(),
      ...(shaped.cookie ? { cookie: shaped.cookie } : {}),
    };
    calls.push(call);
    if (chains && !shaped.unselect)
      chain.observe(call, status, parseBody(e.responseBody), resourceOf(plainPath));
  }

  // Unique names, selected calls first, so a hidden preflight never takes "Log in".
  const taken = new Set<string>();
  for (const c of [...calls.filter((c) => c.include), ...calls.filter((c) => !c.include)])
    c.name = uniqueName(c.name, taken);

  const included = calls.filter((c) => c.include);
  const secretNames = [...new Set(included.flatMap((c) => c.secretRefs))];
  const variables: ApiDraftVariable[] = [
    ...secretNames.map((name) => ({ name, value: '', secret: true })),
    ...hosts.flatMap((h) =>
      h.selected && h.variable ? [{ name: h.variable, value: h.origin, secret: false }] : [],
    ),
  ];

  const warnings: ApiDraftWarning[] = [];
  const cookied = included.filter((c) => c.cookie);
  if (cookied.length) {
    const cookieNames = [
      ...new Set(cookied.flatMap((c) => [...(c.cookie?.sets ?? []), ...(c.cookie?.sends ?? [])])),
    ];
    const relies = cookied.length === 1 ? 'A call relies' : `${cookied.length} calls rely`;
    warnings.push({
      code: 'cookie-session',
      message: `${relies} on browser cookies (${cookieNames.join(', ')}). Runvey does not copy cookies into a workflow: keep the call that sets the session first, or provide the session yourself through the {{sessionCookie}} secret.`,
      callIds: cookied.map((c) => c.id),
    });
  }
  if (reduced)
    warnings.push({
      code: 'reduced-quality',
      message:
        'This draft comes from a stored run: its calls are masked and cut, and at most 200 are kept per step. Values are not passed from one call to the next, and only status codes are checked. Use "Run and capture" for a better draft.',
    });
  if (input.truncated)
    warnings.push({
      code: 'truncated',
      message: 'The capture filled up, so the first calls may be missing. Capture a shorter flow.',
    });
  if (cut)
    warnings.push({
      code: 'truncated',
      message: `This flow made more API calls than a draft holds: it has the first ${MAX_DRAFT_CALLS}.`,
    });

  return {
    source: input.source,
    ...(input.sourceName ? { sourceName: input.sourceName } : {}),
    hosts,
    calls,
    variables,
    warnings,
  };
}
