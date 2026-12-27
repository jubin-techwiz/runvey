import { z } from 'zod';
import { Variable } from './environments.ts';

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
