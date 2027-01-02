// Structured output that Claude's and OpenAI's strict modes accept, and the way back.
//
// Strict (constrained) decoding takes only a subset of JSON Schema: every object closed, every
// property required, no oneOf, no length or number limits, no maps. strictJsonSchema rewrites
// an answer's schema into that subset:
// - an optional property becomes required and nullable, and a null answer means "left out";
// - a map (z.record) becomes a list of { name, value } pairs;
// - oneOf becomes anyOf;
// - a dropped limit (maxLength: 200, …) moves into the description as a hint.
// fromStrictAnswer undoes that on the answer before zod checks it, so the limits still hold.
// It also accepts an answer in the plain shape, from a provider that ignored the schema.

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

// Limits strict mode can't enforce: kept as a hint for the model, checked by zod afterwards.
const HINTS = new Set([
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'pattern',
  'format',
  'maxItems',
  'uniqueItems',
]);
// Dropped without a hint.
const DROPPED = new Set(['$schema', 'id', 'default', 'examples', 'propertyNames']);
const NULL = { type: 'null' };

// A map: an object with no named properties whose values follow a schema.
function isMap(node: Json): boolean {
  return (
    node.type === 'object' &&
    !isObject(node.properties) &&
    (isObject(node.additionalProperties) || node.propertyNames !== undefined)
  );
}

function withHints(out: Json, hints: string[]): Json {
  if (hints.length === 0) return out;
  const note = `(${hints.join(', ')})`;
  out.description = typeof out.description === 'string' ? `${out.description} ${note}` : note;
  return out;
}

function nullable(node: Json): Json {
  if (Array.isArray(node.anyOf)) {
    const hasNull = node.anyOf.some((b) => isObject(b) && b.type === 'null');
    return hasNull ? node : { ...node, anyOf: [...node.anyOf, NULL] };
  }
  return { anyOf: [node, NULL] };
}

function strict(node: unknown): Json {
  if (!isObject(node) || Object.keys(node).length === 0) {
    // Any value at all: strict mode needs a type, so it travels as JSON text.
    return { type: 'string', description: 'Any JSON value, written as JSON text.' };
  }
  if (isMap(node)) {
    const name = withHints(
      { type: 'string' },
      isObject(node.propertyNames)
        ? Object.entries(node.propertyNames)
            .filter(([k]) => HINTS.has(k))
            .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
        : [],
    );
    const value = isObject(node.additionalProperties)
      ? strict(node.additionalProperties)
      : { type: 'string' };
    const out: Json = {
      type: 'array',
      items: {
        type: 'object',
        properties: { name, value },
        required: ['name', 'value'],
        additionalProperties: false,
      },
    };
    if (typeof node.description === 'string') out.description = node.description;
    return out;
  }

  const out: Json = {};
  const hints: string[] = [];
  for (const [k, v] of Object.entries(node)) {
    if (k === '$defs' && isObject(v)) {
      out.$defs = Object.fromEntries(Object.entries(v).map(([n, d]) => [n, strict(d)]));
    } else if ((k === 'oneOf' || k === 'anyOf') && Array.isArray(v)) {
      out.anyOf = v.map(strict);
    } else if (k === 'allOf' && Array.isArray(v)) {
      out.allOf = v.map(strict);
    } else if (k === 'items') {
      out.items = strict(v);
    } else if (k === 'minItems') {
      if (v === 0 || v === 1) out.minItems = v;
      else hints.push(`minItems: ${JSON.stringify(v)}`);
    } else if (HINTS.has(k)) {
      hints.push(`${k}: ${JSON.stringify(v)}`);
    } else if (!DROPPED.has(k) && !['properties', 'required', 'additionalProperties'].includes(k)) {
      out[k] = v;
    }
  }
  const types = Array.isArray(node.type) ? node.type : [node.type];
  if (types.includes('object')) {
    const props = isObject(node.properties) ? node.properties : {};
    const required = new Set(Array.isArray(node.required) ? node.required : []);
    out.properties = Object.fromEntries(
      Object.entries(props).map(([k, p]) => [k, required.has(k) ? strict(p) : nullable(strict(p))]),
    );
    out.required = Object.keys(props);
    out.additionalProperties = false;
  }
  return withHints(out, hints);
}

export function strictJsonSchema(schema: Json): Json {
  return strict(schema);
}

// --- Back to the plain shape ---

type Defs = Record<string, unknown>;

function resolve(node: unknown, defs: Defs): Json {
  let n = node;
  for (let i = 0; i < 20 && isObject(n) && typeof n.$ref === 'string'; i++) {
    n = defs[n.$ref.replace(/^#\/\$defs\//, '')];
  }
  return isObject(n) ? n : {};
}

function fits(branch: Json, value: unknown): boolean {
  if (branch.const !== undefined) return branch.const === value;
  if (Array.isArray(branch.enum)) return branch.enum.includes(value);
  const types = Array.isArray(branch.type) ? branch.type : [branch.type];
  if (branch.type === undefined) return true;
  if (value === null) return types.includes('null');
  if (Array.isArray(value)) return types.includes('array') || isMap(branch);
  if (isObject(value)) return types.includes('object');
  if (typeof value === 'number') return types.includes('number') || types.includes('integer');
  return types.includes(typeof value);
}

// The union branch an answer took: the one whose fixed values (a discriminator) match, else the
// first whose type fits.
function pick(branches: Json[], value: unknown, defs: Defs): Json | undefined {
  const fitting = branches.filter((b) => fits(b, value));
  if (isObject(value)) {
    const matched = fitting.find((b) => {
      const props = isObject(b.properties) ? b.properties : {};
      const fixed = Object.entries(props)
        .map(([k, p]) => [k, resolve(p, defs).const] as const)
        .filter(([, c]) => c !== undefined);
      return fixed.length > 0 && fixed.every(([k, c]) => value[k] === c);
    });
    if (matched) return matched;
  }
  return fitting[0];
}

function back(node: unknown, value: unknown, defs: Defs): unknown {
  const n = resolve(node, defs);
  if (Object.keys(n).length === 0) {
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  const branches = n.anyOf ?? n.oneOf;
  if (Array.isArray(branches)) {
    const b = pick(
      branches.map((x) => resolve(x, defs)),
      value,
      defs,
    );
    return b ? back(b, value, defs) : value;
  }
  if (isMap(n)) {
    const valueSchema = isObject(n.additionalProperties) ? n.additionalProperties : {};
    if (Array.isArray(value)) {
      const pairs = value.filter(
        (p): p is { name: string; value: unknown } => isObject(p) && typeof p.name === 'string',
      );
      if (pairs.length !== value.length) return value;
      return Object.fromEntries(pairs.map((p) => [p.name, back(valueSchema, p.value, defs)]));
    }
    if (isObject(value)) {
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, back(valueSchema, v, defs)]),
      );
    }
    return value;
  }
  if (isObject(n.properties) && isObject(value)) {
    const props = n.properties;
    const required = new Set(Array.isArray(n.required) ? n.required : []);
    const out: Json = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === null && !required.has(k)) continue;
      out[k] = k in props ? back(props[k], v, defs) : v;
    }
    return out;
  }
  if (n.items !== undefined && Array.isArray(value)) {
    return value.map((v) => back(n.items, v, defs));
  }
  return value;
}

// Turns an answer to strictJsonSchema(schema) back into one for schema itself.
export function fromStrictAnswer(schema: Json, value: unknown): unknown {
  const defs = isObject(schema.$defs) ? schema.$defs : {};
  return back(schema, value, defs);
}
