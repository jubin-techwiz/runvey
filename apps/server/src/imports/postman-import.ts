import type { ApiParameter, ApiRequestBody, HttpMethod, Variable } from '@runvey/contracts';
import { isSensitiveName, isTemplateOrRedacted } from '../security/redact.ts';
import { trimTrailingSlashes } from '../util/text.ts';
import { InvalidDefinitionError } from './errors.ts';
import {
  apiFingerprint,
  cleanText,
  MAX_ENDPOINTS,
  type NewDefinition,
  type ParsedImport,
} from './types.ts';

const METHODS = new Set<HttpMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const MAX_DEPTH = 20;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function versionOf(c: Obj): string {
  const schema = str(obj(c.info).schema) ?? '';
  const m = /v(2\.\d)/i.exec(schema);
  return m ? `Postman ${m[1]}` : 'Postman 2.x';
}

const method = (m: unknown): HttpMethod => {
  const upper = String(m ?? 'GET').toUpperCase() as HttpMethod;
  return METHODS.has(upper) ? upper : 'GET';
};

// A request URL as an OpenAPI-style path: https://host/a/:id, {{baseUrl}}/a/{{id}} → /a/{id}.
function pathFromRaw(raw: string): string {
  let path = raw.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, '');
  path = path.replace(/^\{\{[^}]+\}\}\/?/, '');
  path = path.split('?')[0]?.split('#')[0] ?? '';
  if (!path.startsWith('/')) path = `/${path}`;
  path = path.replace(/:([A-Za-z_][\w-]*)/g, '{$1}').replace(/\{\{([^}]+)\}\}/g, '{$1}');
  return path.slice(0, 2048) || '/';
}

function pathOf(url: unknown): string {
  if (typeof url === 'string') return pathFromRaw(url);
  const u = obj(url);
  const raw = str(u.raw) ?? '';
  // With {{variables}} Postman's parsed host/path arrays are unreliable: the raw text is right.
  if (raw.includes('{{') || !Array.isArray(u.path)) return raw ? pathFromRaw(raw) : '/';
  const segments = u.path.map((seg) => {
    const s = typeof seg === 'string' ? seg : String(obj(seg).value ?? '');
    return s.startsWith(':') ? `{${s.slice(1)}}` : s;
  });
  return segments.length ? `/${segments.join('/')}` : pathFromRaw(raw);
}

// Exported collections often carry their author's real credentials as example values. Values
// under credential-like names are dropped (the field stays, empty); {{references}} are kept.
function scrub(name: string | undefined, value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (name && isSensitiveName(name) && !(typeof value === 'string' && isTemplateOrRedacted(value)))
    return null;
  if (Array.isArray(value)) return value.map((v) => scrub(undefined, v));
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Obj).map(([k, v]) => [
        k,
        isSensitiveName(k) && !(typeof v === 'string' && isTemplateOrRedacted(v))
          ? ''
          : scrub(undefined, v),
      ]),
    );
  }
  return value;
}

// Header names that carry credentials whatever they are called: the example is never kept.
const CREDENTIAL_HEADER =
  /^(authorization|proxy-authorization|cookie|x-api-key|api-key|apikey|x-auth-token)$/i;

function parameters(req: Obj, path: string): ApiParameter[] {
  const out: ApiParameter[] = [];
  const url = obj(req.url);
  const push = (
    name: unknown,
    where: ApiParameter['in'],
    value: unknown,
    description: unknown,
    required: boolean,
  ) => {
    const n = cleanText(name, 200);
    if (!n) return;
    const secretHeader = where === 'header' && CREDENTIAL_HEADER.test(n);
    out.push({
      name: n,
      in: where,
      required,
      description: cleanText(description, 2000),
      schema: null,
      example:
        secretHeader && !(typeof value === 'string' && isTemplateOrRedacted(value))
          ? null
          : scrub(n, value),
    });
  };
  for (const v of list(url.variable)) push(v.key, 'path', v.value, v.description, true);
  for (const q of list(url.query))
    if (!q.disabled) push(q.key, 'query', q.value, q.description, false);
  for (const h of list(req.header)) {
    if (!h.disabled && !/^content-type$/i.test(String(h.key ?? '')))
      push(h.key, 'header', h.value, h.description, false);
  }
  // Path placeholders without a variable[] entry.
  const declared = new Set(out.filter((p) => p.in === 'path').map((p) => p.name));
  for (const [, name] of path.matchAll(/\{([^{}/]+)\}/g)) {
    if (name && !declared.has(name)) {
      out.push({
        name,
        in: 'path',
        required: true,
        description: null,
        schema: null,
        example: null,
      });
      declared.add(name);
    }
  }
  return out;
}

function requestBody(req: Obj): ApiRequestBody | null {
  const body = obj(req.body);
  const mode = str(body.mode);
  if (!mode) return null;
  const header = list(req.header).find((h) => /^content-type$/i.test(String(h.key ?? '')));
  if (mode === 'raw') {
    const language = str(obj(obj(body.options).raw).language) ?? 'text';
    const types: Record<string, string> = {
      json: 'application/json',
      xml: 'application/xml',
      html: 'text/html',
      javascript: 'application/javascript',
    };
    const contentType = str(header?.value) ?? types[language] ?? 'text/plain';
    let example: unknown = str(body.raw) ?? '';
    if (/json/.test(contentType) && typeof example === 'string' && example.trim()) {
      try {
        example = JSON.parse(example);
      } catch {
        // Not JSON after all (often it has {{variables}} in it): keep the text.
      }
    }
    return { required: false, contentType, schema: null, example: scrub(undefined, example) };
  }
  if (mode === 'urlencoded' || mode === 'formdata') {
    const fields = Object.fromEntries(
      list(body[mode])
        .filter((kv) => kv.key && !kv.disabled)
        .map((kv) => [String(kv.key), kv.value ?? '']),
    );
    return {
      required: false,
      contentType:
        mode === 'urlencoded' ? 'application/x-www-form-urlencoded' : 'multipart/form-data',
      schema: null,
      example: scrub(undefined, fields),
    };
  }
  if (mode === 'graphql') {
    const gql = obj(body.graphql);
    return {
      required: false,
      contentType: 'application/json',
      schema: null,
      example: scrub(undefined, { query: gql.query ?? '', variables: gql.variables ?? {} }),
    };
  }
  return null;
}

// Every request in the collection, folders flattened into tags such as "Orders / Refunds".
export function flattenItems(
  items: unknown,
  folders: string[] = [],
  depth = 0,
  out: NewDefinition[] = [],
): NewDefinition[] {
  if (depth > MAX_DEPTH)
    throw new InvalidDefinitionError('This collection nests folders more than 20 deep.');
  for (const item of list(items)) {
    if (Array.isArray(item.item)) {
      flattenItems(item.item, [...folders, cleanText(item.name, 200) ?? 'Folder'], depth + 1, out);
      continue;
    }
    if (item.request === undefined) continue;
    if (out.length >= MAX_ENDPOINTS) {
      throw new InvalidDefinitionError(
        `This collection has more than ${MAX_ENDPOINTS} requests. Split it to import it.`,
      );
    }
    const req = typeof item.request === 'string' ? { url: item.request } : obj(item.request);
    const m = method(req.method);
    const path = pathOf(req.url);
    const tag = folders.length ? folders.join(' / ').slice(0, 200) : 'default';
    const summary = cleanText(item.name, 500) ?? `${m} ${path}`;
    out.push({
      tag,
      tags: [tag],
      method: m,
      path,
      operationId: null,
      summary,
      description: cleanText(
        str(req.description) ?? str(obj(req.description).content) ?? item.description,
        20_000,
      ),
      parameters: parameters(req, path),
      requestBody: requestBody(req),
      responses: [],
      specFingerprint: apiFingerprint(m, path, summary),
    });
  }
  return out;
}

// Collection-level auth as default headers, kept with the source (encrypted) and sent only to its hosts.
function authHeaders(auth: unknown): Record<string, string> {
  const a = obj(auth);
  const values = (key: string) =>
    Object.fromEntries(list(a[key]).map((kv) => [String(kv.key), String(kv.value ?? '')]));
  if (a.type === 'bearer') {
    const token = values('bearer').token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  }
  if (a.type === 'basic') {
    const v = values('basic');
    return v.username !== undefined
      ? {
          Authorization: `Basic ${Buffer.from(`${v.username}:${v.password ?? ''}`).toString('base64')}`,
        }
      : {};
  }
  if (a.type === 'apikey') {
    const v = values('apikey');
    return v.key && (v.in ?? 'header') === 'header' ? { [v.key]: v.value ?? '' } : {};
  }
  return {};
}

// The raw URL of the collection's first request, depth first.
function firstRequestUrl(items: unknown): string {
  for (const item of list(items)) {
    if (Array.isArray(item.item)) {
      const nested = firstRequestUrl(item.item);
      if (nested) return nested;
      continue;
    }
    if (typeof item.request === 'string') return item.request;
    const url = obj(item.request).url;
    if (typeof url === 'string') return url;
    const raw = str(obj(url).raw);
    if (raw) return raw;
  }
  return '';
}

// Where the collection's requests go: the http(s) value of the {{variable}} they start with, or
// the origin they spell out.
function baseUrlOf(raw: string, vars: Map<string, string>): string | null {
  const leading = /^\{\{([^{}]+)\}\}/.exec(raw)?.[1];
  const candidate = leading ? vars.get(leading) : /^https?:\/\/[^/?#]+/i.exec(raw)?.[0];
  return candidate && /^https?:\/\//i.test(candidate) ? trimTrailingSlashes(candidate) : null;
}

export function parsePostman(input: unknown): ParsedImport {
  const c = obj(input);
  if (!Array.isArray(c.item)) {
    throw new InvalidDefinitionError(
      "This is a Postman Collection v1, which Runvey can't read. Export it as Collection v2.1 and import that.",
    );
  }
  const definitions = flattenItems(c.item);
  const sourceVariables: Variable[] = list(c.variable)
    .filter((v) => typeof v.key === 'string' && /^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(v.key))
    .slice(0, 200)
    .map((v) => ({
      name: String(v.key),
      value: String(v.value ?? '').slice(0, 65_536),
      secret: v.type === 'secret' || isSensitiveName(String(v.key)),
    }));
  const vars = new Map(sourceVariables.map((v) => [v.name, v.value]));
  const detectedBaseUrl = baseUrlOf(firstRequestUrl(c.item), vars);
  const warnings = definitions.length === 0 ? ['This collection has no requests.'] : [];
  return {
    type: 'postman',
    name: cleanText(obj(c.info).name, 200) ?? 'Postman collection',
    specVersion: versionOf(c),
    definitions,
    detectedBaseUrl,
    detectedAuth: [],
    sourceVariables,
    sourceDefaultHeaders: authHeaders(c.auth),
    warnings,
  };
}
