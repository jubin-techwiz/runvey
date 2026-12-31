import type { ApiRequestBody } from './apis.ts';

// The body a new request starts from: the spec's own example, or else a sample built from the
// body's JSON Schema with placeholder values, so a POST or PUT doesn't start empty.

type Schema = Record<string, unknown>;

const MAX_DEPTH = 8;
// A sample stops growing past this many values, however large the schema.
const MAX_NODES = 500;

const isObject = (v: unknown): v is Schema =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const STRING_FORMATS: Record<string, string> = {
  'date-time': '2026-01-01T00:00:00Z',
  date: '2026-01-01',
  time: '00:00:00',
  email: 'user@example.com',
  uuid: '00000000-0000-0000-0000-000000000000',
  uri: 'https://example.com',
  url: 'https://example.com',
  hostname: 'example.com',
  ipv4: '192.0.2.1',
  ipv6: '2001:db8::1',
};

function typeOf(schema: Schema): string | undefined {
  const { type } = schema;
  if (typeof type === 'string') return type;
  // OpenAPI 3.1 allows a list, such as ["null", "integer"]: the first that isn't null.
  if (Array.isArray(type))
    return type.find((t): t is string => typeof t === 'string' && t !== 'null');
  if (isObject(schema.properties)) return 'object';
  if (schema.items !== undefined) return 'array';
  return undefined;
}

// A placeholder value for a JSON Schema, or undefined when there is nothing to show (an
// unexpanded $ref, a binary string, or past the depth and size limits).
export function sampleFromSchema(schema: unknown): unknown {
  let nodes = 0;
  const walk = (s: unknown, depth: number): unknown => {
    if (!isObject(s) || depth > MAX_DEPTH || nodes >= MAX_NODES) return undefined;
    // The importer leaves a reference it couldn't expand (a cycle) as {"$ref": …}.
    if (typeof s.$ref === 'string') return undefined;
    nodes += 1;
    if (s.example !== undefined) return s.example;
    if (s.default !== undefined) return s.default;
    if (s.const !== undefined) return s.const;
    if (Array.isArray(s.enum) && s.enum.length > 0) return s.enum[0];
    for (const key of ['oneOf', 'anyOf'] as const) {
      const choices = s[key];
      if (Array.isArray(choices) && choices.length > 0) return walk(choices[0], depth + 1);
    }
    if (Array.isArray(s.allOf)) {
      const parts = s.allOf.map((part) => walk(part, depth + 1));
      if (parts.every((p) => p === undefined || isObject(p)))
        return Object.assign({}, ...parts.filter((p) => p !== undefined));
      return parts.find((p) => p !== undefined);
    }
    switch (typeOf(s)) {
      case 'object': {
        const out: Record<string, unknown> = {};
        const properties = isObject(s.properties) ? s.properties : {};
        for (const [name, prop] of Object.entries(properties)) {
          // A read-only property is set by the server, not sent.
          if (isObject(prop) && prop.readOnly === true) continue;
          const value = walk(prop, depth + 1);
          if (value !== undefined) out[name] = value;
        }
        return out;
      }
      case 'array': {
        const item = walk(s.items, depth + 1);
        return item === undefined ? [] : [item];
      }
      case 'string':
        if (s.format === 'binary' || s.format === 'byte') return undefined;
        return (typeof s.format === 'string' && STRING_FORMATS[s.format]) || 'string';
      case 'integer':
      case 'number':
        return typeof s.minimum === 'number' ? s.minimum : 0;
      case 'boolean':
        return true;
      case 'null':
        return null;
      default:
        return undefined;
    }
  };
  return walk(schema, 0);
}

const isJson = (contentType: string) => /[/+]json\b/i.test(contentType);

// The text a new request's body starts with, or undefined to leave it empty.
export function requestBodyText(body: ApiRequestBody | null | undefined): string | undefined {
  if (!body) return undefined;
  const { example } = body;
  if (example !== null && example !== undefined)
    return typeof example === 'string' ? example : JSON.stringify(example, null, 2);
  if (body.schema === null || !isJson(body.contentType)) return undefined;
  const sample = sampleFromSchema(body.schema);
  return sample === undefined ? undefined : JSON.stringify(sample, null, 2);
}
