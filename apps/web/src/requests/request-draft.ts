import type { FormFile, HttpMethod, RequestSpec } from '@runvey/contracts';

export type Pair = { name: string; value: string };

// A request as the editor holds it: rows keep their order and blanks while you type.
export type RequestDraft = {
  method: HttpMethod;
  url: string;
  pathParams: Record<string, string>;
  query: Pair[];
  headers: Pair[];
  // Which body is sent: none, the text body, or form fields and files (multipart/form-data).
  bodyMode: BodyMode;
  body: string;
  form: FormDraft;
};

export type BodyMode = 'none' | 'text' | 'form';
export type FormDraft = { fields: Pair[]; files: FormFile[] };
export const EMPTY_FORM: FormDraft = { fields: [], files: [] };

export const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

// {name} segments, not {{variables}}: a brace that touches another brace is a variable.
const PATH_PARAM = /(?<!\{)\{([A-Za-z0-9_.-]+)\}(?!\})/g;

export function pathParamNames(url: string): string[] {
  return [...new Set([...url.matchAll(PATH_PARAM)].map((m) => m[1] ?? ''))].filter(Boolean);
}

const toPairs = (m: Record<string, string>): Pair[] =>
  Object.entries(m).map(([name, value]) => ({ name, value }));
const toRecord = (rows: Pair[]) =>
  Object.fromEntries(rows.filter((r) => r.name.trim()).map((r) => [r.name.trim(), r.value]));
const hasBody = (method: HttpMethod) => method !== 'GET' && method !== 'HEAD';

export const draftFromSpec = (spec: RequestSpec): RequestDraft => ({
  method: spec.method,
  url: spec.url,
  pathParams: { ...spec.pathParams },
  query: toPairs(spec.query),
  headers: toPairs(spec.headers),
  bodyMode: spec.form ? 'form' : spec.body ? 'text' : 'none',
  body: spec.body ?? '',
  form: spec.form
    ? { fields: spec.form.fields.map((f) => ({ ...f })), files: [...spec.form.files] }
    : EMPTY_FORM,
});

const formOf = (f: FormDraft): NonNullable<RequestSpec['form']> => ({
  fields: f.fields
    .filter((r) => r.name.trim())
    .map((r) => ({ name: r.name.trim(), value: r.value })),
  files: f.files.map((file) => ({ ...file, field: file.field.trim() || 'file' })),
});

// What is sent and saved: only the path parameters the URL still names, the body the mode picks,
// and no body on GET.
export function specFromDraft(d: RequestDraft): RequestSpec {
  const names = pathParamNames(d.url);
  return {
    method: d.method,
    url: d.url.trim(),
    pathParams: Object.fromEntries(names.map((n) => [n, d.pathParams[n] ?? ''])),
    query: toRecord(d.query),
    headers: toRecord(d.headers),
    ...(d.bodyMode === 'text' && d.body && hasBody(d.method) ? { body: d.body } : {}),
    ...(d.bodyMode === 'form' && hasBody(d.method) ? { form: formOf(d.form) } : {}),
  };
}

// The URL as a person reads it before confirming: path parameters filled, joined to the base URL.
// {{variables}} stay as written; the server fills them.
export function displayUrl(d: RequestDraft, baseUrl: string | null | undefined): string {
  const path = d.url
    .trim()
    .replace(PATH_PARAM, (whole, name: string) => d.pathParams[name] || whole);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path) || !baseUrl) return path;
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}
