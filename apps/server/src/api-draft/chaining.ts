import type { ApiDraftCall } from '@runvey/contracts';
import { keySegment } from './json-path-key.ts';
import { singular } from './naming.ts';
import type { KnownValues, SecretNames } from './secrets.ts';

// Finds values a response gives that a later request uses (a sign-in token, a created id), so the
// draft passes them along as {{variables}} instead of the recorded value. A value is looked up when
// a request uses it, and only then does its variable exist and the earlier call get the extract, so
// an id nothing uses never clutters the draft. A token found this way is not a secret to type.

type Candidate = { base: string; jsonPath: string; provider: ApiDraftCall; variable?: string };

const TOKEN_KEYS = new Set(['accesstoken', 'token', 'jwt', 'idtoken']);
const ID_KEY = /^(?:id|[A-Za-z][A-Za-z0-9]*(?:_id|Id))$/;
const MIN_TOKEN = 8;
// Short values (page=1, limit=20, an id of 7) would match unrelated parameters.
const MIN_ID = 3;
const MAX_DEPTH = 4;
const MAX_ARRAY_ITEMS = 10;
const MAX_KEYS = 50;
const MAX_CANDIDATES = 200;

const camel = (s: string) =>
  s.replace(/[^A-Za-z0-9]+(\w)/g, (_, c: string) => c.toUpperCase()).replace(/^[^A-Za-z]+/, '');

export class Chain implements KnownValues {
  private readonly names: SecretNames;
  private readonly reduced: boolean;
  private readonly candidates = new Map<string, Candidate>();
  private used: Candidate[] = [];

  constructor(names: SecretNames, reduced: boolean) {
    this.names = names;
    this.reduced = reduced;
  }

  // The variable that extracts `value`, created on first use.
  get(value: string): string | undefined {
    const c = this.candidates.get(value);
    if (!c) return undefined;
    if (!c.variable) {
      c.variable = this.names.reserve(c.base);
      c.provider.extracts.push({ variable: c.variable, jsonPath: c.jsonPath });
    }
    this.used.push(c);
    return c.variable;
  }

  // The earlier calls the request just shaped used values from (and forgets them).
  takeUsedProviders(): string[] {
    const ids = [...new Set(this.used.map((c) => c.provider.id))];
    this.used = [];
    return ids;
  }

  // What a successful response offers later requests. `resource` names the path's resource, for
  // a bare `id` key.
  observe(call: ApiDraftCall, status: number, body: unknown, resource: string): void {
    if (this.reduced || status >= 400 || !body || typeof body !== 'object') return;
    this.walk(call, body, '$', undefined, resource, 0);
  }

  private walk(
    call: ApiDraftCall,
    node: unknown,
    path: string,
    parentKey: string | undefined,
    resource: string,
    depth: number,
  ): void {
    if (depth > MAX_DEPTH || this.candidates.size >= MAX_CANDIDATES) return;
    if (Array.isArray(node)) {
      node.slice(0, MAX_ARRAY_ITEMS).forEach((item, i) => {
        if (item && typeof item === 'object')
          this.walk(call, item, `${path}[${i}]`, parentKey, resource, depth + 1);
      });
      return;
    }
    for (const [key, value] of Object.entries(node as Record<string, unknown>).slice(0, MAX_KEYS)) {
      const segment = keySegment(key);
      if (segment === null) continue;
      if (value && typeof value === 'object') {
        this.walk(call, value, `${path}${segment}`, key, resource, depth + 1);
        continue;
      }
      if (typeof value !== 'string' && typeof value !== 'number') continue;
      const text = String(value);
      if (this.candidates.has(text)) continue;
      const jsonPath = `${path}${segment}`;
      const tokenKey = TOKEN_KEYS.has(key.toLowerCase().replace(/[_-]/g, ''));
      if (tokenKey && typeof value === 'string' && text.length >= MIN_TOKEN) {
        this.candidates.set(text, { base: camel(key), jsonPath, provider: call });
      } else if (ID_KEY.test(key) && text.length >= MIN_ID) {
        const base = key === 'id' ? `${camel(singular(parentKey ?? resource))}Id` : camel(key);
        this.candidates.set(text, { base: base === 'Id' ? 'id' : base, jsonPath, provider: call });
      }
    }
  }
}
