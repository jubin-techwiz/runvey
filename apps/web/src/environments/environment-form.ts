import {
  type ApiSource,
  type CreateEnvironmentRequest,
  type Environment,
  HeaderName,
  HeaderValue,
  MASKED_VALUE,
  UpdateEnvironmentRequest,
  Variable,
  WebAppInput,
} from '@runvey/contracts';
import { z } from 'zod';

// The environment editor's form: rows for variables and headers, text for the advanced
// options. A row whose value came back masked is `hidden`: it is sent back as *** (the server
// keeps the saved value) until you replace it.

const Row = z.object({
  name: z.string(),
  value: z.string(),
  secret: z.boolean(),
  hidden: z.boolean(),
  // A secret with no value yet, as after Duplicate.
  needsValue: z.boolean().optional(),
});
export type KeyValueRow = z.infer<typeof Row>;

const DUPLICATE = 'This name is already used.';
const isBlank = (r: KeyValueRow) => !r.hidden && r.name.trim() === '' && r.value === '';

function checkRows(
  nameSchema: z.ZodType<string>,
  valueSchema: z.ZodType<string> | null,
  caseInsensitive: boolean,
) {
  return (rows: KeyValueRow[], ctx: z.RefinementCtx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (isBlank(row)) return;
      const name = nameSchema.safeParse(row.name.trim());
      if (!name.success) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'name'],
          message: name.error.issues[0]?.message ?? 'Check this name.',
        });
      } else {
        const key = caseInsensitive ? name.data.toLowerCase() : name.data;
        if (seen.has(key)) ctx.addIssue({ code: 'custom', path: [i, 'name'], message: DUPLICATE });
        seen.add(key);
      }
      const value = valueSchema && !row.hidden ? valueSchema.safeParse(row.value) : null;
      if (value && !value.success) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'value'],
          message: value.error.issues[0]?.message ?? 'Check this value.',
        });
      }
    });
  };
}

const BaseUrl = UpdateEnvironmentRequest.shape.baseUrl.unwrap();

// One row per imported API: its URL, headers and variables in this environment. ownUrl is the
// API's own address, shown as the placeholder.
const ApiRow = z.object({
  sourceId: z.string(),
  sourceName: z.string(),
  ownUrl: z.string(),
  baseUrl: z.string().trim().pipe(BaseUrl),
  variables: z.array(Row).superRefine(checkRows(Variable.shape.name, Variable.shape.value, false)),
  headers: z.array(Row).superRefine(checkRows(HeaderName, HeaderValue, true)),
});
export type ApiRowValues = z.input<typeof ApiRow>;

const WebAppRow = z.object({ name: z.string(), url: z.string() });
const isBlankApp = (w: { name: string; url: string }) =>
  w.name.trim() === '' && w.url.trim() === '';

function checkWebApps(rows: { name: string; url: string }[], ctx: z.RefinementCtx) {
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    if (isBlankApp(row)) return;
    const name = WebAppInput.shape.name.safeParse(row.name.trim());
    if (!name.success) {
      const message = name.error.issues[0]?.message ?? 'Check this name.';
      ctx.addIssue({ code: 'custom', path: [i, 'name'], message });
    } else {
      const key = name.data.toLowerCase();
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: [i, 'name'], message: DUPLICATE });
      seen.add(key);
    }
    const url = WebAppInput.shape.url.safeParse(row.url.trim());
    if (!url.success) {
      const message = url.error.issues[0]?.message ?? 'Check this address.';
      ctx.addIssue({ code: 'custom', path: [i, 'url'], message });
    }
  });
}

export const EnvironmentForm = z.object({
  name: UpdateEnvironmentRequest.shape.name.unwrap(),
  baseUrl: UpdateEnvironmentRequest.shape.baseUrl.unwrap(),
  protected: z.boolean(),
  variables: z.array(Row).superRefine(checkRows(Variable.shape.name, Variable.shape.value, false)),
  headers: z.array(Row).superRefine(checkRows(HeaderName, HeaderValue, true)),
  timeout: z
    .string()
    .trim()
    .refine(
      (v) => v === '' || (/^\d+$/.test(v) && Number(v) >= 100 && Number(v) <= 600_000),
      'Use a whole number of milliseconds from 100 to 600000.',
    ),
  trustedHosts: z.string(),
  allowInsecureTls: z.boolean(),
  apis: z.array(ApiRow),
  webApps: z.array(WebAppRow).superRefine(checkWebApps),
});
export type EnvironmentFormValues = z.input<typeof EnvironmentForm>;

export const emptyRow = (): KeyValueRow => ({ name: '', value: '', secret: false, hidden: false });

const toRows = (list: readonly Variable[]): KeyValueRow[] =>
  list.map((v) => {
    const hidden = v.value === MASKED_VALUE;
    return {
      name: v.name,
      value: hidden ? '' : v.value,
      secret: v.secret || hidden,
      hidden,
      ...(v.needsValue ? { needsValue: true } : {}),
    };
  });
const toHeaderRows = (headers: Record<string, string>): KeyValueRow[] =>
  Object.entries(headers).map(([name, value]) => {
    const hidden = value === MASKED_VALUE;
    return { name, value: hidden ? '' : value, secret: false, hidden };
  });

// Every imported API, with this environment's settings for it where it has some, by name.
function apiRows(env: Environment | null, sources: readonly ApiSource[]): ApiRowValues[] {
  const saved = new Map((env?.apis ?? []).map((a) => [a.sourceId, a]));
  const known = new Map(sources.map((s) => [s.id, s]));
  const ids = [...new Set([...sources.map((s) => s.id), ...saved.keys()])];
  return ids
    .map((id) => {
      const row = saved.get(id);
      const source = known.get(id);
      return {
        sourceId: id,
        sourceName: source?.name ?? row?.sourceName ?? '',
        ownUrl: source?.detectedBaseUrl ?? '',
        baseUrl: row?.baseUrl ?? '',
        variables: toRows(row?.variables ?? []),
        headers: toHeaderRows(row?.defaultHeaders ?? {}),
      };
    })
    .sort((a, b) => a.sourceName.localeCompare(b.sourceName));
}

// Whether the environment holds a secret: then only admins may change where it sends them.
export function holdsSecrets(env: Environment | null): boolean {
  if (!env) return false;
  const hidden = (e: { variables: Variable[]; defaultHeaders: Record<string, string> }) =>
    e.variables.some((v) => v.value === MASKED_VALUE) ||
    Object.values(e.defaultHeaders).includes(MASKED_VALUE);
  return hidden(env) || env.apis.some(hidden);
}

export function toFormValues(
  env: Environment | null,
  sources: readonly ApiSource[] = [],
): EnvironmentFormValues {
  return {
    name: env?.name ?? '',
    baseUrl: env?.baseUrl ?? '',
    protected: env?.protected ?? false,
    variables: toRows(env?.variables ?? []),
    headers: toHeaderRows(env?.defaultHeaders ?? {}),
    timeout: env?.requestTimeoutMs == null ? '' : String(env.requestTimeoutMs),
    trustedHosts: (env?.trustedHosts ?? []).join('\n'),
    allowInsecureTls: env?.allowInsecureTls ?? false,
    apis: apiRows(env, sources),
    webApps: (env?.webApps ?? []).map((w) => ({ name: w.name, url: w.url })),
  };
}

const sentValue = (r: KeyValueRow) => (r.hidden ? MASKED_VALUE : r.value);
const sentVariables = (rows: KeyValueRow[]) =>
  rows
    .filter((r) => !isBlank(r))
    .map((r) => ({ name: r.name.trim(), value: sentValue(r), secret: r.secret }));
const sentHeaders = (rows: KeyValueRow[]) =>
  Object.fromEntries(rows.filter((r) => !isBlank(r)).map((r) => [r.name.trim(), sentValue(r)]));

// Every field, for both create and update: the editor always shows the whole environment. An API
// with nothing set here is left out.
export function toRequest(values: z.output<typeof EnvironmentForm>): CreateEnvironmentRequest {
  return {
    name: values.name,
    baseUrl: values.baseUrl,
    protected: values.protected,
    variables: sentVariables(values.variables),
    defaultHeaders: sentHeaders(values.headers),
    requestTimeoutMs: values.timeout === '' ? null : Number(values.timeout),
    trustedHosts: values.trustedHosts
      .split('\n')
      .map((h) => h.trim())
      .filter(Boolean),
    allowInsecureTls: values.allowInsecureTls,
    apis: values.apis
      .map((a) => ({
        sourceId: a.sourceId,
        baseUrl: a.baseUrl,
        defaultHeaders: sentHeaders(a.headers),
        variables: sentVariables(a.variables),
      }))
      .filter(
        (a) =>
          a.baseUrl !== '' || a.variables.length > 0 || Object.keys(a.defaultHeaders).length > 0,
      ),
    webApps: values.webApps
      .filter((w) => !isBlankApp(w))
      .map((w) => ({ name: w.name.trim(), url: w.url.trim() })),
  };
}
