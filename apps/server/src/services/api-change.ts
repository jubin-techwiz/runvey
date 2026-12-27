import type {
  ApiChangeDetail,
  ApiParameter,
  ApiRequestBody,
  ApiResponse,
  ChangedEndpoint,
  ChangeLevel,
  EditedEndpoint,
  EndpointRef,
  EndpointUsage,
  ImportChangeSummary,
  RemovedEndpoint,
} from '@runvey/contracts';

// What re-importing a definition changes, modelled on oasdiff and openapi-diff: each endpoint's
// method, path, parameters, request body and responses, graded breaking (a client that worked may
// now fail), non-breaking, or info. Pure: the caller passes the stored and the new endpoints.

export type DiffableDef = {
  method: string;
  path: string;
  operationId?: string | null;
  summary?: string | null;
  description?: string | null;
  tag?: string;
  parameters: readonly ApiParameter[];
  requestBody: ApiRequestBody | null;
  responses: readonly ApiResponse[];
  specFingerprint: string;
};
export type StoredDef = DiffableDef & { id: string; edited: boolean };

export const MAX_ENDPOINTS = 500;
export const MAX_DETAILS = 50;
export const MAX_USAGE = 20;
const MAX_DEPTH = 20;
export const MAX_SCHEMA_NODES = 20_000;

const RANK: Record<ChangeLevel, number> = { breaking: 3, 'non-breaking': 2, info: 1 };
const emptyUsage = (): EndpointUsage => ({ tests: [] });

// ── Schema walking ───────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null;

type Limits = {
  maxLength?: number;
  minLength?: number;
  maximum?: number;
  minimum?: number;
  pattern?: string;
};
export type Flat = {
  type: string;
  required: boolean;
  nullable: boolean;
  enum?: unknown[];
  format?: string;
  limits: Limits;
  // Canonical JSON of a oneOf/anyOf here; its variants are not walked.
  composition?: string;
};

// Key-sorted JSON, cycle-safe and bounded (shared subtrees make a naive stringify explode).
function canon(v: unknown): string {
  let budget = 5_000;
  const go = (x: unknown, stack: Set<unknown>): string => {
    if (!isObj(x)) return JSON.stringify(x) ?? 'null';
    if (stack.has(x) || --budget < 0) return '"…"';
    stack.add(x);
    const out = Array.isArray(x)
      ? `[${x.map((i) => go(i, stack)).join(',')}]`
      : `{${Object.keys(x)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${go(x[k], stack)}`)
          .join(',')}}`;
    stack.delete(x);
    return out;
  };
  return go(v, new Set());
}

type NodeInfo = { parts: Obj[]; flat: Omit<Flat, 'required'>; reqs: Set<string> };
const nodeCache = new WeakMap<object, NodeInfo>();

// A schema plus everything merged into it with allOf.
function partsOf(s: unknown, seen: Set<unknown>, depth: number): Obj[] {
  if (!isObj(s) || seen.has(s) || depth > MAX_DEPTH) return [];
  seen.add(s);
  const parts = [s];
  if (Array.isArray(s.allOf)) for (const m of s.allOf) parts.push(...partsOf(m, seen, depth + 1));
  return parts;
}

function typeLabel(parts: Obj[]): string {
  for (const p of parts) {
    if (Array.isArray(p.type)) {
      const t = p.type.filter((x) => x !== 'null').join('|');
      if (t) return t;
    } else if (typeof p.type === 'string' && p.type) return p.type;
  }
  if (parts.some((p) => p.properties)) return 'object';
  if (parts.some((p) => p.items)) return 'array';
  return 'any';
}

// Everything the diff reads from one schema node, computed once per object.
function nodeOf(s: Obj): NodeInfo {
  const hit = nodeCache.get(s);
  if (hit) return hit;
  const parts = partsOf(s, new Set(), 0);
  const en = parts.find((p) => Array.isArray(p.enum))?.enum as unknown[] | undefined;
  const format = parts.find((p) => typeof p.format === 'string')?.format as string | undefined;
  const nullable = parts.some(
    (p) => p.nullable === true || (Array.isArray(p.type) && p.type.includes('null')),
  );
  const limits: Limits = {};
  for (const k of ['maxLength', 'minLength', 'maximum', 'minimum'] as const) {
    const v = parts.find((p) => typeof p[k] === 'number')?.[k];
    if (typeof v === 'number') limits[k] = v;
  }
  const pattern = parts.find((p) => typeof p.pattern === 'string')?.pattern;
  if (typeof pattern === 'string') limits.pattern = pattern;
  const comp = parts.flatMap((p) => [
    ...(Array.isArray(p.oneOf) ? [{ oneOf: p.oneOf }] : []),
    ...(Array.isArray(p.anyOf) ? [{ anyOf: p.anyOf }] : []),
  ]);
  const reqs = new Set<string>(
    parts.flatMap((p) =>
      Array.isArray(p.required) ? p.required.filter((r): r is string => typeof r === 'string') : [],
    ),
  );
  const info: NodeInfo = {
    parts,
    reqs,
    flat: {
      type: typeLabel(parts),
      nullable,
      limits,
      ...(en ? { enum: en } : {}),
      ...(format ? { format } : {}),
      ...(comp.length ? { composition: canon(comp) } : {}),
    },
  };
  nodeCache.set(s, info);
  return info;
}

type Flattened = { map: Map<string, Flat>; nodes: number; truncated: boolean };
const flatCache = new WeakMap<object, Flattened>();

function flatten(schema: unknown, nodeLimit = MAX_SCHEMA_NODES): Flattened {
  if (!isObj(schema)) return { map: new Map(), nodes: 0, truncated: false };
  const cached = flatCache.get(schema);
  if (cached && cached.nodes <= nodeLimit) return cached;
  const out = new Map<string, Flat>();
  let nodes = 0;
  let truncated = false;
  const walk = (
    s: unknown,
    path: string,
    required: boolean,
    depth: number,
    stack: Set<unknown>,
  ) => {
    if (truncated || !isObj(s) || depth > MAX_DEPTH || stack.has(s)) return;
    if (++nodes > nodeLimit) {
      truncated = true;
      return;
    }
    stack.add(s);
    const info = nodeOf(s);
    if (!out.has(path)) out.set(path, { ...info.flat, required });
    for (const p of info.parts) {
      if (isObj(p.properties)) {
        for (const [name, sub] of Object.entries(p.properties)) {
          walk(sub, path ? `${path}.${name}` : name, info.reqs.has(name), depth + 1, stack);
        }
      }
      if (isObj(p.items)) walk(p.items, `${path}[]`, false, depth + 1, stack);
    }
    stack.delete(s);
  };
  walk(schema, '', false, 0, new Set());
  const result = { map: out, nodes, truncated };
  if (!truncated) flatCache.set(schema, result);
  return result;
}

// A schema as path → facts: "user.email", "items[].qty"; the root is "". oneOf/anyOf stay opaque.
export const flattenSchema = (schema: unknown): Map<string, Flat> => flatten(schema).map;

const parentOf = (key: string): string => {
  if (key.endsWith('[]')) return key.slice(0, -2);
  const i = key.lastIndexOf('.');
  return i < 0 ? '' : key.slice(0, i);
};
const isItems = (key: string) => key.endsWith('[]');
const enumKey = (v: unknown) => JSON.stringify(v);

// ── Endpoint diff ────────────────────────────────────────────────────────────

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const isSuccess = (status: string) => /^2/.test(status.trim());
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const locLabel = (p: Pick<ApiParameter, 'in'>) => `${cap(p.in)} parameter`;

function diffEnum(oldE: unknown[] | undefined, newE: unknown[] | undefined) {
  if (!oldE || !newE) return { removed: [] as unknown[], added: [] as unknown[] };
  const o = new Set(oldE.map(enumKey));
  const n = new Set(newE.map(enumKey));
  return {
    removed: oldE.filter((v) => !n.has(enumKey(v))),
    added: newE.filter((v) => !o.has(enumKey(v))),
  };
}
const list = (vs: unknown[]) =>
  vs.map((v) => (typeof v === 'string' ? `"${v}"` : String(v))).join(', ');
const propLabel = (key: string) =>
  key === ''
    ? ''
    : key === '[]'
      ? 'array items'
      : isItems(key)
        ? `items of "${key.slice(0, -2)}"`
        : `property "${key}"`;

type Add = (level: ChangeLevel, code: string, message: string) => void;

// Request constraints: tighter (accepts less) is breaking, looser is not.
function diffRequestConstraints(o: Flat, n: Flat, who: string, add: Add) {
  const num = (k: 'maxLength' | 'minLength' | 'maximum' | 'minimum', tighterWhenLower: boolean) => {
    const a = o.limits[k];
    const b = n.limits[k];
    if (a === b) return;
    if (b === undefined) {
      add('non-breaking', 'request-constraint-loosened', `${who}: ${k} ${a} was removed`);
      return;
    }
    if (a === undefined) {
      add('breaking', 'request-constraint-tightened', `${who}: ${k} set to ${b}`);
      return;
    }
    const tighter = tighterWhenLower ? b < a : b > a;
    add(
      tighter ? 'breaking' : 'non-breaking',
      tighter ? 'request-constraint-tightened' : 'request-constraint-loosened',
      `${who}: ${k} ${b < a ? 'reduced' : 'raised'} from ${a} to ${b}`,
    );
  };
  num('maxLength', true);
  num('maximum', true);
  num('minLength', false);
  num('minimum', false);
  const po = o.limits.pattern;
  const pn = n.limits.pattern;
  if (po !== pn) {
    if (pn === undefined)
      add('non-breaking', 'request-constraint-loosened', `${who}: pattern was removed`);
    else
      add(
        'breaking',
        'request-constraint-tightened',
        `${who}: pattern ${po === undefined ? 'was added' : 'changed'}`,
      );
  }
  if (!o.enum && n.enum)
    add('breaking', 'request-constraint-tightened', `${who}: now limited to ${list(n.enum)}`);
  else if (o.enum && !n.enum)
    add(
      'non-breaking',
      'request-constraint-loosened',
      `${who}: no longer limited to a fixed list of values`,
    );
  if (o.nullable && !n.nullable)
    add('breaking', 'request-nullable-removed', `${who} no longer accepts null`);
  else if (!o.nullable && n.nullable)
    add('non-breaking', 'request-nullable-added', `${who} now accepts null`);
}

function compositionInfo(O: Map<string, Flat>, N: Map<string, Flat>, add: Add) {
  for (const [key, o] of O) {
    const n = N.get(key);
    if (n && o.composition !== n.composition) {
      add(
        'info',
        'schema-composition-changed',
        `Schema composition (oneOf/anyOf) at ${key === '' ? 'the root' : key} changed. Check it by hand.`,
      );
    }
  }
}

function diffParameters(oldDef: DiffableDef, newDef: DiffableDef, pair: Pair, add: Add) {
  const pk = (p: ApiParameter) => `${p.in}:${p.name}`;
  const oldP = new Map(oldDef.parameters.map((p) => [pk(p), p]));
  const newP = new Map(newDef.parameters.map((p) => [pk(p), p]));
  const movedFrom = new Set<string>();
  for (const [k, np] of newP) {
    const op = oldP.get(k);
    if (!op) {
      const moved = [...oldP.values()].find(
        (o) => o.name === np.name && !newP.has(pk(o)) && !movedFrom.has(pk(o)),
      );
      if (moved) {
        movedFrom.add(pk(moved));
        add(
          'breaking',
          'request-param-location-changed',
          `Parameter "${np.name}" moved from ${moved.in} to ${np.in}`,
        );
      } else if (np.required) {
        add(
          'breaking',
          'request-param-required-added',
          `Required ${locLabel(np).toLowerCase()} "${np.name}" was added`,
        );
      } else {
        add(
          'non-breaking',
          'request-param-added',
          `Optional ${locLabel(np).toLowerCase()} "${np.name}" was added`,
        );
      }
      continue;
    }
    const who = `${locLabel(np)} "${np.name}"`;
    if (!op.required && np.required)
      add('breaking', 'request-param-required', `${who} is now required`);
    else if (op.required && !np.required)
      add('non-breaking', 'request-param-optional', `${who} is now optional`);
    const pr = pair(op.schema, np.schema);
    const os = pr?.[0].get('');
    const ns = pr?.[1].get('');
    if (!os || !ns) continue;
    if (os.type !== 'any' && ns.type !== 'any' && os.type !== ns.type) {
      add(
        'breaking',
        'request-param-type-changed',
        `${who} changed type from ${os.type} to ${ns.type}`,
      );
    } else if (os.format !== ns.format) {
      add(
        'breaking',
        'request-param-format-changed',
        `${who} changed format from ${os.format ?? 'none'} to ${ns.format ?? 'none'}`,
      );
    }
    const e = diffEnum(os.enum, ns.enum);
    if (e.removed.length)
      add(
        'breaking',
        'request-enum-value-removed',
        `${who}: value ${list(e.removed)} is no longer accepted`,
      );
    if (e.added.length)
      add(
        'non-breaking',
        'request-enum-value-added',
        `${who}: value ${list(e.added)} is now accepted`,
      );
    diffRequestConstraints(os, ns, who, add);
  }
  for (const [k, op] of oldP) {
    if (!newP.has(k) && !movedFrom.has(k))
      add('info', 'request-param-removed', `${locLabel(op)} "${op.name}" was removed`);
  }
}

function diffRequestBody(
  ob: ApiRequestBody | null,
  nb: ApiRequestBody | null,
  pair: Pair,
  add: Add,
) {
  if (!ob && nb) {
    if (nb.required)
      add('breaking', 'request-body-required-added', 'A required request body was added');
    else add('non-breaking', 'request-body-added', 'An optional request body was added');
    return;
  }
  if (ob && !nb) {
    add('info', 'request-body-removed', 'The request body was removed');
    return;
  }
  if (!ob || !nb) return;
  if (!ob.required && nb.required)
    add('breaking', 'request-body-required', 'Request body is now required');
  else if (ob.required && !nb.required)
    add('non-breaking', 'request-body-optional', 'Request body is now optional');
  if (ob.contentType && nb.contentType && ob.contentType !== nb.contentType) {
    add(
      'breaking',
      'request-content-type-removed',
      `Request content type "${ob.contentType}" was removed (now "${nb.contentType}")`,
    );
  }
  const pr = pair(ob.schema, nb.schema);
  if (!pr) return;
  const [O, N] = pr;
  const or = O.get('');
  const nr = N.get('');
  if (or && nr && or.type !== 'any' && nr.type !== 'any' && or.type !== nr.type) {
    add(
      'breaking',
      'request-body-type-changed',
      `Request body changed type from ${or.type} to ${nr.type}`,
    );
  }
  for (const [key, n] of N) {
    const o = O.get(key);
    if (key === '') {
      if (o) diffRequestConstraints(o, n, 'Request body', add);
      continue;
    }
    if (!o) {
      if (isItems(key) || (parentOf(key) !== '' && !O.has(parentOf(key)))) continue;
      if (n.required)
        add(
          'breaking',
          'request-property-required-added',
          `Request body property "${key}" was added and is required`,
        );
      else
        add('non-breaking', 'request-property-added', `Request body property "${key}" was added`);
      continue;
    }
    if (o.type !== 'any' && n.type !== 'any' && o.type !== n.type) {
      add(
        'breaking',
        'request-property-type-changed',
        `Request body ${propLabel(key)} changed type from ${o.type} to ${n.type}`,
      );
    }
    if (!isItems(key)) {
      if (!o.required && n.required)
        add(
          'breaking',
          'request-property-required',
          `Request body property "${key}" is now required`,
        );
      else if (o.required && !n.required)
        add(
          'non-breaking',
          'request-property-optional',
          `Request body property "${key}" is now optional`,
        );
    }
    const e = diffEnum(o.enum, n.enum);
    if (e.removed.length)
      add(
        'breaking',
        'request-enum-value-removed',
        `Request body ${propLabel(key)}: value ${list(e.removed)} is no longer accepted`,
      );
    if (e.added.length)
      add(
        'non-breaking',
        'request-enum-value-added',
        `Request body ${propLabel(key)}: value ${list(e.added)} is now accepted`,
      );
    diffRequestConstraints(o, n, `Request body ${propLabel(key)}`, add);
  }
  for (const key of O.keys()) {
    if (key === '' || N.has(key) || isItems(key)) continue;
    if (parentOf(key) !== '' && !N.has(parentOf(key))) continue;
    add('info', 'request-property-removed', `Request body property "${key}" was removed`);
  }
  compositionInfo(O, N, add);
}

function diffResponses(oldDef: DiffableDef, newDef: DiffableDef, pair: Pair, add: Add) {
  const oldR = new Map(oldDef.responses.map((r) => [r.status, r]));
  const newR = new Map(newDef.responses.map((r) => [r.status, r]));
  for (const [status, or] of oldR) {
    const nr = newR.get(status);
    if (!nr) {
      if (isSuccess(status))
        add('breaking', 'response-success-removed', `Success response ${status} was removed`);
      else add('info', 'response-status-removed', `Response ${status} was removed`);
      continue;
    }
    if (or.contentType && or.contentType !== nr.contentType) {
      add(
        'breaking',
        'response-content-type-removed',
        `Response ${status}: content type "${or.contentType}" was removed${nr.contentType ? ` (now "${nr.contentType}")` : ''}`,
      );
    } else if (!or.contentType && nr.contentType) {
      add(
        'non-breaking',
        'response-content-type-added',
        `Response ${status}: content type "${nr.contentType}" was added`,
      );
    }
    const pr = pair(or.schema, nr.schema);
    if (!pr) continue;
    const [O, N] = pr;
    const ro = O.get('');
    const rn = N.get('');
    if (ro && rn && ro.type !== 'any' && rn.type !== 'any' && ro.type !== rn.type) {
      add(
        'breaking',
        'response-type-changed',
        `Response ${status} changed type from ${ro.type} to ${rn.type}`,
      );
    }
    for (const [key, o] of O) {
      const n = N.get(key);
      if (key === '') {
        if (n && !o.nullable && n.nullable)
          add('breaking', 'response-nullable-added', `Response ${status} can now be null`);
        else if (n && o.nullable && !n.nullable)
          add('non-breaking', 'response-nullable-removed', `Response ${status} is no longer null`);
        continue;
      }
      if (!n) {
        if (isItems(key) || (parentOf(key) !== '' && !N.has(parentOf(key)))) continue;
        add(
          'breaking',
          'response-property-removed',
          `Response ${status}: property "${key}" was removed`,
        );
        continue;
      }
      if (o.type !== 'any' && n.type !== 'any' && o.type !== n.type) {
        add(
          'breaking',
          'response-property-type-changed',
          `Response ${status}: ${propLabel(key)} changed type from ${o.type} to ${n.type}`,
        );
      }
      if (!o.nullable && n.nullable)
        add(
          'breaking',
          'response-nullable-added',
          `Response ${status}: ${propLabel(key)} can now be null`,
        );
      else if (o.nullable && !n.nullable)
        add(
          'non-breaking',
          'response-nullable-removed',
          `Response ${status}: ${propLabel(key)} is no longer null`,
        );
      if (!isItems(key) && o.required && !n.required) {
        add(
          'breaking',
          'response-property-optional',
          `Response ${status}: property "${key}" is no longer always present`,
        );
      }
      const e = diffEnum(o.enum, n.enum);
      if (e.added.length) {
        add(
          'info',
          'response-enum-value-added',
          `Response ${status}: ${propLabel(key)} gained value ${list(e.added)} (clients with strict enum handling may break)`,
        );
      }
      if (e.removed.length) {
        add(
          'non-breaking',
          'response-enum-value-removed',
          `Response ${status}: ${propLabel(key)} no longer returns value ${list(e.removed)}`,
        );
      }
    }
    for (const key of N.keys()) {
      if (key === '' || isItems(key) || O.has(key)) continue;
      if (parentOf(key) !== '' && !O.has(parentOf(key))) continue;
      add(
        'non-breaking',
        'response-property-added',
        `Response ${status}: property "${key}" was added`,
      );
    }
    compositionInfo(O, N, add);
  }
  for (const status of newR.keys()) {
    if (!oldR.has(status))
      add('non-breaking', 'response-status-added', `Response ${status} was added`);
  }
}

type Pair = (a: unknown, b: unknown) => [Map<string, Flat>, Map<string, Flat>] | null;

export function diffEndpoint(oldDef: DiffableDef, newDef: DiffableDef): ApiChangeDetail[] {
  const out: ApiChangeDetail[] = [];
  const add: Add = (level, code, message) => out.push({ level, code, message });
  // Schema nodes walked for this endpoint. Once spent, schemas aren't compared, so half a walk
  // can't report properties as removed.
  let budget = MAX_SCHEMA_NODES;
  let tooLarge = false;
  const pair: Pair = (a, b) => {
    if (budget <= 0) {
      tooLarge = true;
      return null;
    }
    const fa = flatten(a, budget);
    budget -= fa.nodes;
    const fb = flatten(b, Math.max(budget, 0));
    budget -= fb.nodes;
    if (fa.truncated || fb.truncated) {
      tooLarge = true;
      return null;
    }
    return [fa.map, fb.map];
  };

  // The identity can be an operationId that moved.
  if (oldDef.method !== newDef.method)
    add(
      'breaking',
      'endpoint-method-changed',
      `Method changed from ${oldDef.method} to ${newDef.method}`,
    );
  if (oldDef.path !== newDef.path)
    add('breaking', 'endpoint-path-changed', `Path changed from ${oldDef.path} to ${newDef.path}`);
  diffParameters(oldDef, newDef, pair, add);
  diffRequestBody(oldDef.requestBody, newDef.requestBody, pair, add);
  diffResponses(oldDef, newDef, pair, add);
  if (text(oldDef.summary) !== text(newDef.summary))
    add('info', 'summary-changed', 'Summary changed');
  if (text(oldDef.description) !== text(newDef.description))
    add('info', 'description-changed', 'Description changed');
  if (text(oldDef.tag) !== text(newDef.tag))
    add('info', 'tag-changed', `Tag changed from "${text(oldDef.tag)}" to "${text(newDef.tag)}"`);
  if (text(oldDef.operationId) !== text(newDef.operationId))
    add('info', 'operation-id-changed', 'Operation id changed');
  if (tooLarge) add('info', 'schema-too-large', 'Schema too large to compare fully');
  return out.sort((a, b) => RANK[b.level] - RANK[a.level]);
}

// ── Summary ──────────────────────────────────────────────────────────────────

const refOf = (d: DiffableDef & { id?: string }): EndpointRef => ({
  method: d.method,
  path: d.path,
  ...(d.operationId ? { operationId: d.operationId } : {}),
  ...(d.summary ? { summary: d.summary } : {}),
  ...(d.id ? { apiId: d.id } : {}),
});

// Each endpoint's identity: its fingerprint plus the how-many-th time that fingerprint occurs, so
// broken definitions that repeat an operationId pair up in order instead of collapsing.
export function keyed<T extends DiffableDef>(defs: readonly T[]): Map<string, T> {
  const seen = new Map<string, number>();
  const out = new Map<string, T>();
  for (const d of defs) {
    const n = seen.get(d.specFingerprint) ?? 0;
    seen.set(d.specFingerprint, n + 1);
    out.set(`${d.specFingerprint}#${n}`, d);
  }
  return out;
}

const worst = (details: ApiChangeDetail[]): ChangeLevel =>
  details.reduce<ChangeLevel>((w, d) => (RANK[d.level] > RANK[w] ? d.level : w), 'info');

export type UsageLookup = (apiId: string) => EndpointUsage | undefined;

// Compares the stored endpoints (in creation order) with the new definition's. Edited endpoints are
// reported apart, never as changed or removed.
export function summarizeChanges(
  stored: readonly StoredDef[],
  fresh: readonly DiffableDef[],
  usageOf: UsageLookup = () => undefined,
): ImportChangeSummary {
  const usage = (id: string) => usageOf(id) ?? emptyUsage();
  const oldByKey = keyed(stored);
  const newByKey = keyed(fresh);

  const added: EndpointRef[] = [];
  const changedAll: ChangedEndpoint[] = [];
  const editedAll: EditedEndpoint[] = [];
  const removedAll: RemovedEndpoint[] = [];
  for (const [key, n] of newByKey) {
    const o = oldByKey.get(key);
    if (!o) {
      added.push(refOf(n));
      continue;
    }
    const details = diffEndpoint(o, n);
    if (o.edited) {
      editedAll.push({ ...refOf(o), inSpec: true, details, usage: usage(o.id) });
    } else if (details.length) {
      changedAll.push({
        ...refOf(n),
        apiId: o.id,
        level: worst(details),
        details,
        usage: usage(o.id),
      });
    }
  }
  for (const [key, o] of oldByKey) {
    if (newByKey.has(key)) continue;
    if (o.edited) editedAll.push({ ...refOf(o), inSpec: false, details: [], usage: usage(o.id) });
    else removedAll.push({ ...refOf(o), usage: usage(o.id) });
  }

  const inUse = (u: EndpointUsage) => u.tests.length > 0;
  const byPath = (a: EndpointRef, b: EndpointRef) =>
    a.path.localeCompare(b.path) || a.method.localeCompare(b.method);
  changedAll.sort((a, b) => RANK[b.level] - RANK[a.level] || byPath(a, b));
  // Endpoints that tests use come first, so the cap never hides them.
  removedAll.sort((a, b) => Number(inUse(b.usage)) - Number(inUse(a.usage)) || byPath(a, b));
  added.sort(byPath);
  editedAll.sort(byPath);

  const counts = {
    added: added.length,
    removed: removedAll.length,
    changed: changedAll.length,
    edited: editedAll.length,
    breaking: removedAll.length + changedAll.filter((c) => c.level === 'breaking').length,
    removedInUse: removedAll.filter((r) => inUse(r.usage)).length,
  };

  let truncated = changedAll.some((c) => c.details.some((d) => d.code === 'schema-too-large'));
  const capList = <T>(xs: T[]): T[] => {
    if (xs.length <= MAX_ENDPOINTS) return xs;
    truncated = true;
    return xs.slice(0, MAX_ENDPOINTS);
  };
  const capUsage = (u: EndpointUsage): EndpointUsage =>
    u.tests.length <= MAX_USAGE
      ? u
      : { tests: u.tests.slice(0, MAX_USAGE), testsTotal: u.tests.length };
  const capDetails = <T extends { details: ApiChangeDetail[]; usage: EndpointUsage }>(x: T): T => {
    if (x.details.length > MAX_DETAILS) truncated = true;
    return { ...x, usage: capUsage(x.usage), details: x.details.slice(0, MAX_DETAILS) };
  };

  return {
    unchanged: counts.added + counts.removed + counts.changed + counts.edited === 0,
    added: capList(added),
    removed: capList(removedAll).map((r) => ({ ...r, usage: capUsage(r.usage) })),
    changed: capList(changedAll).map(capDetails),
    edited: capList(editedAll).map(capDetails),
    counts,
    truncated,
  };
}
