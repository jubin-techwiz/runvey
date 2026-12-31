import {
  type CreateEnvironmentRequest,
  type Environment,
  HeaderName,
  HeaderValue,
  MASKED_VALUE,
  UpdateEnvironmentRequest,
  Variable,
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
});
export type EnvironmentFormValues = z.input<typeof EnvironmentForm>;

export const emptyRow = (): KeyValueRow => ({ name: '', value: '', secret: false, hidden: false });

export function toFormValues(env: Environment | null): EnvironmentFormValues {
  return {
    name: env?.name ?? '',
    baseUrl: env?.baseUrl ?? '',
    protected: env?.protected ?? false,
    variables: (env?.variables ?? []).map((v) => {
      const hidden = v.value === MASKED_VALUE;
      return { name: v.name, value: hidden ? '' : v.value, secret: v.secret || hidden, hidden };
    }),
    headers: Object.entries(env?.defaultHeaders ?? {}).map(([name, value]) => {
      const hidden = value === MASKED_VALUE;
      return { name, value: hidden ? '' : value, secret: false, hidden };
    }),
    timeout: env?.requestTimeoutMs == null ? '' : String(env.requestTimeoutMs),
    trustedHosts: (env?.trustedHosts ?? []).join('\n'),
    allowInsecureTls: env?.allowInsecureTls ?? false,
  };
}

const sentValue = (r: KeyValueRow) => (r.hidden ? MASKED_VALUE : r.value);

// Every field, for both create and update: the editor always shows the whole environment.
// API settings and web apps are not on this form yet, so they go back as loaded; the server
// restores any masked value.
export function toRequest(
  values: z.output<typeof EnvironmentForm>,
  env: Environment | null,
): CreateEnvironmentRequest {
  return {
    name: values.name,
    baseUrl: values.baseUrl,
    protected: values.protected,
    variables: values.variables
      .filter((r) => !isBlank(r))
      .map((r) => ({ name: r.name.trim(), value: sentValue(r), secret: r.secret })),
    defaultHeaders: Object.fromEntries(
      values.headers.filter((r) => !isBlank(r)).map((r) => [r.name.trim(), sentValue(r)]),
    ),
    requestTimeoutMs: values.timeout === '' ? null : Number(values.timeout),
    trustedHosts: values.trustedHosts
      .split('\n')
      .map((h) => h.trim())
      .filter(Boolean),
    allowInsecureTls: values.allowInsecureTls,
    apis: (env?.apis ?? []).map(({ sourceId, baseUrl, defaultHeaders, variables }) => ({
      sourceId,
      baseUrl,
      defaultHeaders,
      variables: variables.map(({ name, value, secret }) => ({ name, value, secret })),
    })),
    webApps: (env?.webApps ?? []).map(({ name, url }) => ({ name, url })),
  };
}
