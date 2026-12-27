import { InvalidDefinitionError, NOT_A_DEFINITION } from './errors.ts';
import { parseYamlText, type YamlOptions, YamlTooSlowError } from './yaml-parse.ts';

// YAML anchors (&a) and aliases (*a) can expand exponentially (a "billion laughs" attack).
// Real definitions use a handful; past this the text is refused.
const MAX_YAML_ALIASES = 100;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

// JSON first (the common case, and faster), then YAML. Returns the parsed document.
export async function parseDefinitionText(
  raw: string,
  yaml: Omit<YamlOptions, 'maxAliasCount'> = {},
): Promise<unknown> {
  const text = raw.replace(/^\uFEFF/, '');
  const trimmed = text.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(text);
    } catch {
      // YAML is a superset of JSON: fall through, so a YAML flow mapping still parses.
    }
  }
  let doc: unknown;
  try {
    doc = await parseYamlText(text, { ...yaml, maxAliasCount: MAX_YAML_ALIASES });
  } catch (err) {
    if (err instanceof YamlTooSlowError) {
      throw new InvalidDefinitionError(
        'This YAML is too large to read in time. Convert it to JSON, which Runvey reads much faster, and import that.',
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    if (/alias/i.test(message)) {
      throw new InvalidDefinitionError(
        `This YAML uses too many aliases (more than ${MAX_YAML_ALIASES} *references), so Runvey won't expand it.`,
      );
    }
    throw new InvalidDefinitionError(
      `This isn't valid JSON or YAML: ${message.split('\n')[0]?.slice(0, 200)}`,
    );
  }
  if (!isPlainObject(doc)) throw new InvalidDefinitionError(NOT_A_DEFINITION);
  return doc;
}

export type ImportFormat = 'openapi' | 'postman';

export function detectImportFormat(doc: unknown): ImportFormat | undefined {
  if (!isPlainObject(doc)) return undefined;
  if (typeof doc.openapi === 'string' || typeof doc.swagger === 'string') return 'openapi';
  const info = doc.info;
  if (isPlainObject(info) && Array.isArray(doc.item)) return 'postman';
  // Postman v1 collections: recognised so the error can say what to do.
  if (Array.isArray(doc.requests) && typeof doc.name === 'string') return 'postman';
  return undefined;
}
