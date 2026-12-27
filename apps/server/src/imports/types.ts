import type {
  ApiParameter,
  ApiRequestBody,
  ApiResponse,
  DetectedAuth,
  HttpMethod,
  SourceType,
  Variable,
} from '@runvey/contracts';

// One endpoint, as an importer produces it (before it is stored).
export type NewDefinition = {
  tag: string;
  tags: string[];
  method: HttpMethod;
  path: string;
  operationId: string | null;
  summary: string | null;
  description: string | null;
  parameters: ApiParameter[];
  requestBody: ApiRequestBody | null;
  responses: ApiResponse[];
  // Identity across re-imports: the operationId, else METHOD:path.
  specFingerprint: string;
};

export type ParsedImport = {
  type: SourceType;
  name: string;
  specVersion: string;
  definitions: NewDefinition[];
  detectedBaseUrl: string | null;
  detectedAuth: DetectedAuth[];
  sourceVariables: Variable[];
  sourceDefaultHeaders: Record<string, string>;
  warnings: string[];
};

export const MAX_ENDPOINTS = 5000;

export const apiFingerprint = (method: string, path: string, operationId: string | null): string =>
  operationId?.trim() || `${method.toUpperCase()}:${path}`;

// Text from a definition, trimmed to a sane length; control characters removed.
export function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
  const s = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return s ? s.slice(0, max) : null;
}
