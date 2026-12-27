import { z } from 'zod';
import { HeaderName, HeaderValue, Variable } from './environments.ts';

export const HttpMethod = z
  .enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
  .meta({ id: 'HttpMethod' });
export type HttpMethod = z.infer<typeof HttpMethod>;

export const ParamLocation = z
  .enum(['path', 'query', 'header', 'cookie'])
  .meta({ id: 'ParamLocation' });
export type ParamLocation = z.infer<typeof ParamLocation>;

// JSON Schema fragments and examples, as the definition wrote them. Recursive schemas keep a
// {"$ref": "#/…"} where they refer back to themselves.
const Json = z.unknown();

export const ApiParameter = z
  .object({
    name: z.string(),
    in: ParamLocation,
    required: z.boolean(),
    description: z.string().nullable(),
    schema: Json.nullable(),
    example: Json.nullable(),
  })
  .meta({ id: 'ApiParameter' });
export type ApiParameter = z.infer<typeof ApiParameter>;

export const ApiRequestBody = z
  .object({
    required: z.boolean(),
    contentType: z.string(),
    schema: Json.nullable(),
    example: Json.nullable(),
  })
  .meta({ id: 'ApiRequestBody' });
export type ApiRequestBody = z.infer<typeof ApiRequestBody>;

export const ApiResponse = z
  .object({
    status: z.string(),
    description: z.string().nullable(),
    contentType: z.string().nullable(),
    schema: Json.nullable(),
    example: Json.nullable(),
  })
  .meta({ id: 'ApiResponse' });
export type ApiResponse = z.infer<typeof ApiResponse>;

export const SourceType = z.enum(['openapi', 'postman']).meta({ id: 'SourceType' });
export type SourceType = z.infer<typeof SourceType>;

// How a definition reached Runvey: fetched from a URL, uploaded as a file, or pasted.
export const SourceOrigin = z.enum(['url', 'file', 'paste']).meta({ id: 'SourceOrigin' });
export type SourceOrigin = z.infer<typeof SourceOrigin>;

// What a definition says about authentication. Runvey only hints with this; it never applies
// credentials from a definition.
export const DetectedAuth = z
  .object({
    id: z.string(),
    type: z.enum(['http-basic', 'http-bearer', 'apiKey', 'oauth2', 'openIdConnect', 'other']),
    in: z.enum(['header', 'query', 'cookie']).optional(),
    name: z.string().optional(),
    description: z.string().nullable(),
  })
  .meta({ id: 'DetectedAuth' });
export type DetectedAuth = z.infer<typeof DetectedAuth>;

export const ApiSource = z
  .object({
    id: z.string(),
    name: z.string(),
    type: SourceType,
    origin: SourceOrigin,
    // The URL it was fetched from (url), or the file name (file); null when pasted.
    location: z.string().nullable(),
    // "OpenAPI 3.1", "Swagger 2.0", "Postman 2.1".
    specVersion: z.string(),
    apiCount: z.number().int().nonnegative(),
    detectedBaseUrl: z.string().nullable(),
    detectedAuth: z.array(DetectedAuth),
    // Values from the definition (server variables, collection variables). Secrets show as ***.
    variables: z.array(Variable),
    defaultHeaders: z.record(z.string(), z.string()),
    importedAt: z.iso.datetime(),
  })
  .meta({ id: 'ApiSource' });
export type ApiSource = z.infer<typeof ApiSource>;

export const SourceList = z.object({ sources: z.array(ApiSource) }).meta({ id: 'SourceList' });
export type SourceList = z.infer<typeof SourceList>;

const SpecUrl = z
  .url({ protocol: /^https?$/, error: 'Use an http:// or https:// address' })
  .max(2048);

export const DiscoverRequest = z.object({ url: SpecUrl }).meta({ id: 'DiscoverRequest' });
export type DiscoverRequest = z.infer<typeof DiscoverRequest>;

export const SpecGroup = z.object({ name: z.string(), url: z.string() }).meta({ id: 'SpecGroup' });
export type SpecGroup = z.infer<typeof SpecGroup>;

// One definition at that address, or a page (Swagger UI, swagger-config) that lists several.
export const DiscoverResponse = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('definition'),
      type: SourceType,
      title: z.string(),
      specVersion: z.string(),
      apiCount: z.number().int().nonnegative(),
    }),
    z.object({
      kind: z.literal('groups'),
      groups: z.array(SpecGroup),
      primaryName: z.string().nullable(),
    }),
  ])
  .meta({ id: 'DiscoverResponse' });
export type DiscoverResponse = z.infer<typeof DiscoverResponse>;

export const ImportRequest = z
  .union([
    z.object({ url: SpecUrl }),
    z.object({
      content: z.string().min(1, 'Paste a definition.'),
      fileName: z.string().max(200).optional(),
    }),
  ])
  .meta({ id: 'ImportRequest' });
export type ImportRequest = z.infer<typeof ImportRequest>;

export const ImportResult = z
  .object({
    sourceId: z.string(),
    apiCount: z.number().int().nonnegative(),
    warnings: z.array(z.string()),
  })
  .meta({ id: 'ImportResult' });
export type ImportResult = z.infer<typeof ImportResult>;

// ── Catalog ──────────────────────────────────────────────────────────────────

export const ApiDefinition = z
  .object({
    id: z.string(),
    sourceId: z.string(),
    tag: z.string(),
    tags: z.array(z.string()),
    method: HttpMethod,
    path: z.string(),
    operationId: z.string().nullable(),
    summary: z.string().nullable(),
    description: z.string().nullable(),
    parameters: z.array(ApiParameter),
    requestBody: ApiRequestBody.nullable(),
    responses: z.array(ApiResponse),
    // Changed in Runvey since it was imported: a re-import asks before replacing it.
    edited: z.boolean(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'ApiDefinition' });
export type ApiDefinition = z.infer<typeof ApiDefinition>;

export const ApiSummary = ApiDefinition.pick({
  id: true,
  sourceId: true,
  tag: true,
  method: true,
  path: true,
  operationId: true,
  summary: true,
  edited: true,
}).meta({ id: 'ApiSummary' });
export type ApiSummary = z.infer<typeof ApiSummary>;

export const MAX_API_PAGE = 1000;

export const ApiQuery = z
  .object({
    q: z.string().trim().max(200).optional(),
    tag: z.string().max(200).optional(),
    sourceId: z.string().max(64).optional(),
    method: HttpMethod.optional(),
    limit: z.coerce.number().int().min(1).max(MAX_API_PAGE).default(200),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .meta({ id: 'ApiQuery' });
export type ApiQuery = z.infer<typeof ApiQuery>;

export const ApiList = z
  .object({ apis: z.array(ApiSummary), total: z.number().int().nonnegative() })
  .meta({ id: 'ApiList' });
export type ApiList = z.infer<typeof ApiList>;

export const TagList = z
  .object({ tags: z.array(z.object({ name: z.string(), count: z.number().int().nonnegative() })) })
  .meta({ id: 'TagList' });
export type TagList = z.infer<typeof TagList>;

export const UpdateApiRequest = z
  .object({
    tag: z.string().trim().min(1).max(200),
    tags: z.array(z.string().trim().min(1).max(200)).max(50),
    method: HttpMethod,
    path: z.string().startsWith('/', 'A path starts with /.').max(2048),
    summary: z.string().max(500).nullable(),
    description: z.string().max(20_000).nullable(),
    parameters: z.array(ApiParameter).max(200),
    requestBody: ApiRequestBody.nullable(),
    responses: z.array(ApiResponse).max(100),
  })
  .partial()
  .meta({ id: 'UpdateApiRequest' });
export type UpdateApiRequest = z.infer<typeof UpdateApiRequest>;

// ── Re-import review ─────────────────────────────────────────────────────────

export const ChangeLevel = z.enum(['breaking', 'non-breaking', 'info']).meta({ id: 'ChangeLevel' });
export type ChangeLevel = z.infer<typeof ChangeLevel>;

export const ApiChangeDetail = z
  .object({ level: ChangeLevel, code: z.string(), message: z.string() })
  .meta({ id: 'ApiChangeDetail' });
export type ApiChangeDetail = z.infer<typeof ApiChangeDetail>;

// The tests that use an endpoint. Always empty until tests exist (M2).
export const EndpointUsage = z
  .object({
    tests: z.array(z.object({ id: z.string(), name: z.string() })),
    // The full number, when tests was cut short.
    testsTotal: z.number().int().optional(),
  })
  .meta({ id: 'EndpointUsage' });
export type EndpointUsage = z.infer<typeof EndpointUsage>;

export const EndpointRef = z
  .object({
    method: z.string(),
    path: z.string(),
    operationId: z.string().optional(),
    summary: z.string().optional(),
    apiId: z.string().optional(),
  })
  .meta({ id: 'EndpointRef' });
export type EndpointRef = z.infer<typeof EndpointRef>;

export const ChangedEndpoint = EndpointRef.extend({
  level: ChangeLevel,
  details: z.array(ApiChangeDetail),
  usage: EndpointUsage,
}).meta({ id: 'ChangedEndpoint' });
export type ChangedEndpoint = z.infer<typeof ChangedEndpoint>;

export const RemovedEndpoint = EndpointRef.extend({ usage: EndpointUsage }).meta({
  id: 'RemovedEndpoint',
});
export type RemovedEndpoint = z.infer<typeof RemovedEndpoint>;

// An endpoint changed in Runvey. details compare the Runvey version (old) with the definition
// (new); inSpec is false when the new definition no longer has it.
export const EditedEndpoint = EndpointRef.extend({
  inSpec: z.boolean(),
  details: z.array(ApiChangeDetail),
  usage: EndpointUsage,
}).meta({ id: 'EditedEndpoint' });
export type EditedEndpoint = z.infer<typeof EditedEndpoint>;

export const ImportChangeSummary = z
  .object({
    unchanged: z.boolean(),
    added: z.array(EndpointRef),
    removed: z.array(RemovedEndpoint),
    changed: z.array(ChangedEndpoint),
    edited: z.array(EditedEndpoint),
    counts: z.object({
      added: z.number().int(),
      removed: z.number().int(),
      changed: z.number().int(),
      edited: z.number().int(),
      breaking: z.number().int(),
      removedInUse: z.number().int(),
    }),
    // Lists or details were cut to keep the answer small; counts are always complete.
    truncated: z.boolean(),
  })
  .meta({ id: 'ImportChangeSummary' });
export type ImportChangeSummary = z.infer<typeof ImportChangeSummary>;

export const ReimportPreviewRequest = z
  .object({
    // A URL source is fetched again from its address, or from this one if it moved.
    url: SpecUrl.optional(),
    // The new text of a file or pasted source.
    content: z.string().min(1, 'Paste a definition.').optional(),
  })
  .refine((v) => !(v.url && v.content), 'Send a URL or the content, not both.')
  .meta({ id: 'ReimportPreviewRequest' });
export type ReimportPreviewRequest = z.infer<typeof ReimportPreviewRequest>;

export const ReimportPreview = z
  .object({
    previewId: z.string(),
    expiresAt: z.iso.datetime(),
    changes: ImportChangeSummary,
    warnings: z.array(z.string()),
  })
  .meta({ id: 'ReimportPreview' });
export type ReimportPreview = z.infer<typeof ReimportPreview>;

export const ReimportApplyRequest = z
  .object({
    previewId: z.string().min(1).max(64),
    // Keep endpoints changed in Runvey as they are (true), or replace them with the definition's.
    keepEdited: z.boolean(),
  })
  .meta({ id: 'ReimportApplyRequest' });
export type ReimportApplyRequest = z.infer<typeof ReimportApplyRequest>;

// ── Try ──────────────────────────────────────────────────────────────────────

export const TryRequest = z
  .object({
    // The catalog endpoint this request is for: its source's variables and headers apply.
    apiId: z.string().max(64).optional(),
    method: HttpMethod,
    // A full URL, or a path joined to the environment's base URL. {{variables}} are filled in.
    url: z.string().trim().min(1, 'Enter a URL or a path.').max(8192),
    // Values for {name} parts of the URL's path, encoded when sent.
    pathParams: z
      .record(z.string().min(1).max(128), z.string().max(8192))
      .refine((m) => Object.keys(m).length <= 50, 'Use at most 50 path parameters')
      .default({}),
    headers: z
      .record(HeaderName, HeaderValue)
      .refine((m) => Object.keys(m).length <= 100, 'Use at most 100 headers')
      .default({}),
    query: z
      .record(z.string().min(1).max(512), z.string().max(8192))
      .refine((m) => Object.keys(m).length <= 100, 'Use at most 100 query parameters')
      .default({}),
    body: z
      .string()
      .max(10 * 1024 * 1024)
      .optional(),
    // Which environment: this one, none (null), or your selected one (omitted).
    environmentId: z.string().max(64).nullable().optional(),
    // Required to send to a protected (production) environment.
    confirmProduction: z.boolean().optional(),
  })
  .meta({ id: 'TryRequest' });
export type TryRequest = z.infer<typeof TryRequest>;

export const TryResponse = z
  .object({
    status: z.number().int(),
    statusText: z.string(),
    headers: z.record(z.string(), z.string()),
    // The response body as text, or base64 when it isn't text (bodyEncoding).
    body: z.string(),
    bodyEncoding: z.enum(['text', 'base64']),
    durationMs: z.number().int().nonnegative(),
    sizeBytes: z.number().int().nonnegative(),
    // The body was cut at the configured response size limit.
    truncated: z.boolean(),
    // What was sent, after variables and default headers. Secret values show as [REDACTED].
    request: z.object({
      method: HttpMethod,
      url: z.string(),
      headers: z.record(z.string(), z.string()),
    }),
    environmentId: z.string().nullable(),
    warnings: z.array(z.string()),
  })
  .meta({ id: 'TryResponse' });
export type TryResponse = z.infer<typeof TryResponse>;
