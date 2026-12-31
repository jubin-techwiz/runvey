import type {
  ApiParameter,
  ApiRequestBody,
  ApiResponse,
  HttpMethod,
  ParamLocation,
} from '@runvey/contracts';
import { InvalidDefinitionError } from './errors.ts';
import { extractAuthSchemes, extractServer } from './openapi-auth.ts';
import { createRefResolver } from './ref-resolver.ts';
import {
  apiFingerprint,
  cleanText,
  MAX_ENDPOINTS,
  type NewDefinition,
  type ParsedImport,
} from './types.ts';

const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const LOCATIONS = new Set<ParamLocation>(['path', 'query', 'header', 'cookie']);

// Budget for expanding references across the whole definition (see ref-resolver.ts).
const LIMITS = { maxNodes: 2_000_000, maxDepth: 12 };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
const orNull = (v: unknown) => (v === undefined ? null : v);
const compact = (o: Obj) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

function specVersionOf(doc: Obj): string {
  if (typeof doc.swagger === 'string') {
    if (doc.swagger.startsWith('2.')) return 'Swagger 2.0';
  } else if (typeof doc.openapi === 'string') {
    const m = /^3\.(0|1)\./.exec(`${doc.openapi}.`);
    if (m) return `OpenAPI 3.${m[1]}`;
  }
  throw new InvalidDefinitionError(
    `Runvey imports Swagger 2.0 and OpenAPI 3.0 and 3.1. This definition says ${String(doc.swagger ?? doc.openapi).slice(0, 20)}.`,
  );
}

const firstJsonType = (types: string[]) => types.find((t) => /json/i.test(t)) ?? types[0];

// parameters (OpenAPI 3 and Swagger 2), with Swagger 2's body and formData handled as the body.
function toParameters(list: unknown[]): ApiParameter[] {
  const out: ApiParameter[] = [];
  const seen = new Set<string>();
  // Operation-level parameters come last and override path-level ones with the same name and place.
  for (const raw of [...list].reverse()) {
    const p = obj(raw);
    const where = p.in as ParamLocation;
    const name = cleanText(p.name, 200);
    if (!name || !LOCATIONS.has(where) || seen.has(`${where}:${name}`)) continue;
    seen.add(`${where}:${name}`);
    // Swagger 2 puts the schema's fields on the parameter itself.
    const schema =
      p.schema ?? (p.type ? compact({ type: p.type, format: p.format, enum: p.enum }) : undefined);
    out.unshift({
      name,
      in: where,
      required: where === 'path' || p.required === true,
      description: cleanText(p.description, 2000),
      schema: orNull(schema),
      example: orNull(p.example ?? obj(p.schema).example),
    });
  }
  return out;
}

// OpenAPI 3's named examples ({name: {summary, value}}): the first one's value. An example kept
// only at an external URL isn't fetched.
function firstExample(examples: unknown): unknown {
  for (const entry of Object.values(obj(examples))) {
    const value = obj(entry).value;
    if (value !== undefined) return value;
  }
  return undefined;
}

function toRequestBody(op: Obj, params: unknown[]): ApiRequestBody | null {
  const body = obj(op.requestBody);
  const content = obj(body.content);
  const types = Object.keys(content);
  if (types.length) {
    const type = firstJsonType(types) ?? types[0] ?? 'application/json';
    const media = obj(content[type]);
    return {
      required: body.required === true,
      contentType: type,
      schema: orNull(media.schema),
      example: orNull(media.example ?? firstExample(media.examples)),
    };
  }
  const bodyParam = params.map(obj).find((p) => p.in === 'body');
  if (bodyParam) {
    const consumes = Array.isArray(op.consumes)
      ? op.consumes.filter((c): c is string => typeof c === 'string')
      : [];
    return {
      required: bodyParam.required === true,
      contentType: firstJsonType(consumes) ?? 'application/json',
      schema: orNull(bodyParam.schema),
      example: null,
    };
  }
  const form = params.map(obj).filter((p) => p.in === 'formData');
  if (form.length) {
    const hasFile = form.some((p) => p.type === 'file');
    return {
      required: form.some((p) => p.required === true),
      contentType: hasFile ? 'multipart/form-data' : 'application/x-www-form-urlencoded',
      schema: {
        type: 'object',
        properties: Object.fromEntries(
          form.map((p) => [
            String(p.name),
            p.type === 'file' ? { type: 'string', format: 'binary' } : { type: p.type ?? 'string' },
          ]),
        ),
      },
      example: null,
    };
  }
  return null;
}

function toResponses(raw: unknown): ApiResponse[] {
  return Object.entries(obj(raw))
    .slice(0, 100)
    .map(([status, value]) => {
      const def = obj(value);
      const content = obj(def.content);
      const types = Object.keys(content);
      const type = firstJsonType(types) ?? null;
      const media = type ? obj(content[type]) : {};
      return {
        status: status.slice(0, 10),
        description: cleanText(def.description, 2000),
        contentType: type,
        schema: orNull(type ? media.schema : def.schema),
        example: orNull(
          type
            ? (media.example ?? firstExample(media.examples))
            : obj(def.examples)['application/json'],
        ),
      };
    });
}

const tagsOf = (op: Obj, path: string): string[] => {
  const tags = Array.isArray(op.tags)
    ? op.tags.map((t) => cleanText(t, 200)).filter((t): t is string => !!t)
    : [];
  return tags.length ? tags : [path.split('/').filter(Boolean)[0]?.slice(0, 200) ?? 'default'];
};

// Every operation of an OpenAPI 3 or Swagger 2 definition, with references resolved.
export function parseOpenApi(input: unknown, opts: { specUrl?: string }): ParsedImport {
  const doc = obj(input);
  const specVersion = specVersionOf(doc);
  const resolve = createRefResolver(doc, LIMITS);
  const definitions: NewDefinition[] = [];
  const warnings: string[] = [];

  for (const [path, rawItem] of Object.entries(obj(doc.paths))) {
    if (!path.startsWith('/')) continue;
    const item = obj(resolve(rawItem));
    const shared = Array.isArray(item.parameters) ? item.parameters : [];
    for (const method of METHODS) {
      const op = obj(item[method.toLowerCase()]);
      if (!item[method.toLowerCase()]) continue;
      if (definitions.length >= MAX_ENDPOINTS) {
        throw new InvalidDefinitionError(
          `This definition has more than ${MAX_ENDPOINTS} endpoints. Split it to import it.`,
        );
      }
      const params = [...shared, ...(Array.isArray(op.parameters) ? op.parameters : [])];
      const tags = tagsOf(op, path);
      const operationId = cleanText(op.operationId, 200);
      definitions.push({
        tag: tags[0] ?? 'default',
        tags,
        method,
        path: path.slice(0, 2048),
        operationId,
        summary: cleanText(op.summary, 500),
        description: cleanText(op.description, 20_000),
        parameters: toParameters(params),
        requestBody: toRequestBody(op, params),
        responses: toResponses(op.responses),
        specFingerprint: apiFingerprint(method, path, operationId),
      });
    }
  }
  if (definitions.length === 0) warnings.push('This definition has no endpoints.');

  const server = extractServer(doc, opts.specUrl);
  if (!server && !opts.specUrl && (Array.isArray(doc.servers) || typeof doc.swagger === 'string')) {
    warnings.push(
      "The definition's server address is relative, so set the base URL in an environment.",
    );
  }
  const title = cleanText(obj(doc.info).title, 200);
  return {
    type: 'openapi',
    name: title ?? (opts.specUrl ? new URL(opts.specUrl).host : 'Imported API'),
    specVersion,
    definitions,
    detectedBaseUrl: server?.baseUrl ?? null,
    detectedAuth: extractAuthSchemes(doc),
    sourceVariables: Object.entries(server?.variables ?? {}).map(([name, value]) => ({
      name,
      value,
      secret: false,
    })),
    sourceDefaultHeaders: {},
    warnings,
  };
}
