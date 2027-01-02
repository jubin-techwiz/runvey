import { z } from 'zod';
import { TestKind } from './kinds.ts';

// Hidden values are shown and sent back as this. Sending it back keeps the saved value.
export const MASKED_VALUE = '***';

const MAX_VALUE = 65_536;

export const VariableName = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/,
    'Start with a letter or _, then letters, digits, _ . or -',
  );

export const Variable = z
  .object({
    name: VariableName,
    value: z.string().max(MAX_VALUE),
    // Hidden after saving: shown as *** and sent only to the environment's own hosts.
    secret: z.boolean().default(false),
    // Read-only: a secret with no value yet, as after Duplicate. Ignored when sent.
    needsValue: z.boolean().optional(),
  })
  .meta({ id: 'Variable' });
export type Variable = z.infer<typeof Variable>;

const Variables = z
  .array(Variable)
  .max(200)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const v of list) {
      if (seen.has(v.name)) {
        ctx.addIssue({
          code: 'custom',
          message: `Each variable needs a different name: "${v.name}" is used twice.`,
        });
        return;
      }
      seen.add(v.name);
    }
  });

// RFC 9110 token for the name; no line breaks in the value (they would inject headers).
export const HeaderName = z
  .string()
  .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/, 'Not a valid header name');
export const HeaderValue = z
  .string()
  .max(8192)
  .regex(/^[^\r\n]*$/, 'A header value cannot contain line breaks');

const Headers = z
  .record(HeaderName, HeaderValue)
  .refine((m) => Object.keys(m).length <= 50, 'Use at most 50 default headers');

const BaseUrl = z.union([
  z.literal(''),
  z.url({ protocol: /^https?$/, error: 'Use an http:// or https:// address' }),
]);

const Name = z.string().trim().min(1, 'Give the environment a name.').max(80);

// A web app's address in this environment: an origin and maybe a path, never a query or fragment.
// A trailing slash is dropped so `https://a.example/shop/` and `https://a.example/shop` match alike.
const WebAppUrl = z
  .url({ protocol: /^https?$/, error: 'Use an http:// or https:// address' })
  .max(2048)
  .refine((u) => !/[?#]/.test(u), 'Leave out the ? and # parts: give the address only.')
  .transform((u) => u.replace(/\/+$/, ''));

export const WebAppInput = z
  .object({ name: VariableName, url: WebAppUrl })
  .meta({ id: 'WebAppInput' });

export const WebApp = z.object({ name: z.string(), url: z.string() }).meta({ id: 'WebApp' });
export type WebApp = z.infer<typeof WebApp>;

const WebApps = z
  .array(WebAppInput)
  .max(50)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const [i, w] of list.entries()) {
      const key = w.name.toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({ code: 'custom', path: [i, 'name'], message: 'This name is already used.' });
        return;
      }
      seen.add(key);
    }
  });

// One imported API's settings in one environment. Every part is optional.
export const EnvironmentApiInput = z
  .object({
    sourceId: z.string().min(1),
    baseUrl: BaseUrl.default(''),
    defaultHeaders: Headers.default({}),
    variables: Variables.default([]),
  })
  .meta({ id: 'EnvironmentApiInput' });
export type EnvironmentApiInput = z.input<typeof EnvironmentApiInput>;

const EnvironmentApis = z
  .array(EnvironmentApiInput)
  .max(200)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const [i, a] of list.entries()) {
      if (seen.has(a.sourceId)) {
        ctx.addIssue({ code: 'custom', path: [i, 'sourceId'], message: 'Each API appears once.' });
        return;
      }
      seen.add(a.sourceId);
    }
  });

export const EnvironmentApi = z
  .object({
    sourceId: z.string(),
    sourceName: z.string(),
    baseUrl: z.string(),
    defaultHeaders: z.record(z.string(), z.string()),
    variables: z.array(Variable),
  })
  .meta({ id: 'EnvironmentApi' });
export type EnvironmentApi = z.infer<typeof EnvironmentApi>;

const TrustedHosts = z.array(z.string().trim().min(1).max(253)).max(50);

export const Environment = z
  .object({
    id: z.string(),
    name: z.string(),
    baseUrl: z.string(),
    variables: z.array(Variable),
    defaultHeaders: z.record(z.string(), z.string()),
    requestTimeoutMs: z.number().int().nullable(),
    allowInsecureTls: z.boolean(),
    trustedHosts: z.array(z.string()),
    protected: z.boolean(),
    apis: z.array(EnvironmentApi),
    webApps: z.array(WebApp),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Environment' });
export type Environment = z.infer<typeof Environment>;

export const EnvironmentList = z
  .object({ environments: z.array(Environment) })
  .meta({ id: 'EnvironmentList' });
export type EnvironmentList = z.infer<typeof EnvironmentList>;

const fields = {
  baseUrl: BaseUrl,
  variables: Variables,
  defaultHeaders: Headers,
  // Overrides the 30-second default for every request against this environment.
  requestTimeoutMs: z.number().int().min(100).max(600_000).nullable(),
  // Skip TLS certificate checks: internal or self-signed APIs only.
  allowInsecureTls: z.boolean(),
  trustedHosts: TrustedHosts,
  protected: z.boolean(),
  apis: EnvironmentApis,
  webApps: WebApps,
};

export const CreateEnvironmentRequest = z
  .object({
    name: Name,
    baseUrl: fields.baseUrl.default(''),
    variables: fields.variables.default([]),
    defaultHeaders: fields.defaultHeaders.default({}),
    requestTimeoutMs: fields.requestTimeoutMs.default(null),
    allowInsecureTls: fields.allowInsecureTls.default(false),
    trustedHosts: fields.trustedHosts.default([]),
    protected: fields.protected.default(false),
    apis: fields.apis.default([]),
    webApps: fields.webApps.default([]),
  })
  .meta({ id: 'CreateEnvironmentRequest' });
export type CreateEnvironmentRequest = z.infer<typeof CreateEnvironmentRequest>;

// Only the fields sent change. Values sent as *** keep their saved value.
export const UpdateEnvironmentRequest = z
  .object({
    name: Name.optional(),
    baseUrl: fields.baseUrl.optional(),
    variables: fields.variables.optional(),
    defaultHeaders: fields.defaultHeaders.optional(),
    requestTimeoutMs: fields.requestTimeoutMs.optional(),
    allowInsecureTls: fields.allowInsecureTls.optional(),
    trustedHosts: fields.trustedHosts.optional(),
    protected: fields.protected.optional(),
    apis: fields.apis.optional(),
    webApps: fields.webApps.optional(),
    // The updatedAt of the copy being edited. When it is no longer current, the save is refused
    // (412) instead of overwriting someone else's changes.
    expectedUpdatedAt: z.iso.datetime().optional(),
  })
  .meta({ id: 'UpdateEnvironmentRequest' });
export type UpdateEnvironmentRequest = z.infer<typeof UpdateEnvironmentRequest>;

export const SelectedEnvironment = z
  .object({ environmentId: z.string().nullable() })
  .meta({ id: 'SelectedEnvironment' });
export type SelectedEnvironment = z.infer<typeof SelectedEnvironment>;

// What an environment lacks for a test, found before it runs. A warning: it never blocks a run.
export const EnvironmentGap = z
  .discriminatedUnion('kind', [
    // An API the test calls by path that has no URL in this environment or of its own.
    z.object({ kind: z.literal('api'), apiName: z.string(), uses: z.number().int() }),
    // Two or more APIs would all go to the environment's one fallback URL.
    z.object({
      kind: z.literal('shared-fallback'),
      apiNames: z.array(z.string()),
      uses: z.number().int(),
    }),
    // A {{name}} in a URL that nothing defines.
    z.object({ kind: z.literal('name'), name: z.string(), uses: z.number().int() }),
    // A workflow variable or extract named like a web app, which hides it.
    z.object({ kind: z.literal('hidden-web-app'), name: z.string(), by: z.string() }),
  ])
  .meta({ id: 'EnvironmentGap' });
export type EnvironmentGap = z.infer<typeof EnvironmentGap>;

export const EnvironmentCheck = z
  .object({ gaps: z.array(EnvironmentGap) })
  .meta({ id: 'EnvironmentCheck' });
export type EnvironmentCheck = z.infer<typeof EnvironmentCheck>;

// inputs: names the run will be given (comma-separated), so they count as defined.
export const EnvironmentCheckQuery = z
  .object({
    kind: TestKind,
    id: z.string().min(1).max(64),
    inputs: z.string().max(13_000).optional(),
  })
  .meta({ id: 'EnvironmentCheckQuery' });
export type EnvironmentCheckQuery = z.infer<typeof EnvironmentCheckQuery>;
