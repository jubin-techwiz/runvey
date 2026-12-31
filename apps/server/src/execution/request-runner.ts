import type { RequestSpec, RunStepRequest, RunStepResponse } from '@runvey/contracts';
import type { Db } from '../db/client.ts';
import { HttpError } from '../errors.ts';
import { DefinitionRepository } from '../repositories/definition-repository.ts';
import { SecretCodec } from '../repositories/secret-codec.ts';
import { SourceRepository, type SourceRow } from '../repositories/source-repository.ts';
import { credentialHostsFor, guardDefaultCredentials } from '../security/credential-hosts.ts';
import type { Keyring } from '../security/encryption.ts';
import { formatBytes, type GuardedResponse, guardedRequest } from '../security/guarded-http.ts';
import { KnownSecrets } from '../security/known-secrets.ts';
import type { NetGuard } from '../security/net-guard.ts';
import { isBenignHeaderName, isSecretVariable } from '../security/secret-fields.ts';
import { applySecretMarkers, protectSecretVariables } from '../security/secret-interpolation.ts';
import type { RunEnvironment } from '../services/environment-service.ts';
import {
  findUnresolved,
  interpolate,
  interpolateString,
  unresolvedWarning,
} from '../util/interpolate.ts';
import { trimTrailingSlashes } from '../util/text.ts';
import { toCurl } from './curl.ts';
import { buildMultipart, type RequestFileReader } from './multipart.ts';

export const DEFAULT_TIMEOUT_MS = 30_000;
const NO_BASE = 'Choose an environment with a base URL, or enter a full URL.';
const NO_BASE_FOR = (api: string, env: string) =>
  `${env} has no URL for ${api}. Add one in Settings → Environments → ${env}.`;
const NO_ENV_FOR = (api: string) => `Pick an environment, or give ${api} a base URL.`;

export type BaseUrlFrom = 'api-row' | 'fallback' | 'api' | 'none';

// Where a request for an API goes, first match wins: the environment's URL for that API, the
// environment's fallback base URL, the API's own URL. Without rows this is what it always was.
export function resolveBaseUrl(
  env: RunEnvironment | undefined,
  source: Pick<SourceRow, 'id' | 'serviceBaseUrl' | 'detectedBaseUrl'> | undefined,
): { base: string; from: BaseUrlFrom } {
  const row = source && env?.apis.find((a) => a.sourceId === source.id);
  if (row?.baseUrl) return { base: row.baseUrl, from: 'api-row' };
  if (env?.baseUrl) return { base: env.baseUrl, from: 'fallback' };
  const own = source?.serviceBaseUrl || source?.detectedBaseUrl;
  if (own) return { base: own, from: 'api' };
  return { base: '', from: 'none' };
}
const TEXTUAL =
  /^(text\/|application\/(json|xml|javascript|ecmascript|x-www-form-urlencoded|ya?ml|x-yaml|graphql|x-ndjson)|application\/[\w.+-]+\+(json|xml))/i;
// {name} in a path. Variables were filled in already, so {{…}} is gone by now.
const PATH_PARAM = /\{([^{}/?#]+)\}/g;

type Headers = Record<string, string>;

// Later layers win, matching names case-insensitively; a blank value never replaces a real one
// (a blank row is usually an unfilled "add header" row).
export function mergeHeaders(...layers: Array<Headers | undefined>): Headers {
  const byLower = new Map<string, [string, string]>();
  for (const layer of layers) {
    for (const [key, value] of Object.entries(layer ?? {})) {
      const existing = byLower.get(key.toLowerCase());
      if (value === '' && existing && existing[1] !== '') continue;
      byLower.set(key.toLowerCase(), [key, value]);
    }
  }
  return Object.fromEntries(byLower.values());
}

function joinUrl(base: string, path: string): string {
  return `${trimTrailingSlashes(base)}/${path.replace(/^\/+/, '')}`;
}

function withQuery(raw: string, query: Record<string, string>): string {
  const entries = Object.entries(query);
  if (entries.length === 0) return raw;
  const qs = new URLSearchParams(entries).toString();
  const [head, hash] = raw.split('#', 2) as [string, string | undefined];
  return `${head}${head.includes('?') ? '&' : '?'}${qs}${hash !== undefined ? `#${hash}` : ''}`;
}

// Fills {name} in the path (not the query or fragment) from pathParams, encoded.
function withPathParams(
  url: string,
  params: Record<string, string>,
): { url: string; warnings: string[] } {
  const cut = url.search(/[?#]/);
  const [path, rest] = cut === -1 ? [url, ''] : [url.slice(0, cut), url.slice(cut)];
  const warnings: string[] = [];
  const filled = path.replace(PATH_PARAM, (whole, name: string) => {
    const value = Object.hasOwn(params, name) ? params[name] : undefined;
    if (!value) {
      warnings.push(`Path parameter {${name}} has no value.`);
      return whole;
    }
    return encodeURIComponent(value);
  });
  return { url: filled + rest, warnings };
}

const flatHeaders = (h: Record<string, string | string[] | undefined>): Headers =>
  Object.fromEntries(
    Object.entries(h)
      .filter((e): e is [string, string | string[]] => e[1] !== undefined)
      .map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v]),
  );

export function responseView(res: GuardedResponse, durationMs: number): RunStepResponse {
  const contentType = res.headers['content-type'];
  const textual = !contentType || TEXTUAL.test(contentType);
  return {
    status: res.status,
    statusText: res.statusMessage,
    headers: flatHeaders(res.headers),
    body: res.body.toString(textual ? 'utf8' : 'base64'),
    bodyEncoding: textual ? 'text' : 'base64',
    sizeBytes: res.body.length,
    truncated: res.truncated,
    durationMs,
  };
}

export type SendInput = {
  spec: RequestSpec;
  // The catalog endpoint: its source's variables, headers and base URL apply. One that no longer
  // exists is skipped (the request still goes out).
  apiId?: string | null | undefined;
  env: RunEnvironment | undefined;
  // Workflow, run-time and extracted values, on top of the source's and environment's. They are
  // plain values (a name here stops being secret) unless named in secretVars.
  extraVars?: Record<string, string> | undefined;
  // Names in extraVars whose values came from a secret: they stay masked and go only to the
  // environment's credential hosts.
  secretVars?: ReadonlySet<string> | undefined;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
};

export type SentRequest = {
  // What was sent, with real values: mask (maskStep, KnownSecrets) before storing or showing.
  request: RunStepRequest;
  response: GuardedResponse | null;
  view: RunStepResponse | null;
  // Why nothing came back: the request could not be built or sent, or was cancelled.
  error: string | null;
  failure: HttpError | null;
  durationMs: number;
  warnings: string[];
  curl: string;
  // Every secret value this request could have used.
  known: KnownSecrets;
};

// Builds and sends one request (Try, a test case, an API step): the source's and environment's
// variables and default headers apply, each record's credentials go only to that record's hosts,
// and every secret that could be used is registered for masking.
export class RequestRunner {
  private readonly definitions: DefinitionRepository;
  private readonly sources: SourceRepository;
  readonly guard: NetGuard;
  private readonly files: RequestFileReader | undefined;

  constructor(deps: { db: Db; keyring: Keyring; guard: NetGuard; files?: RequestFileReader }) {
    this.definitions = new DefinitionRepository(deps.db);
    this.sources = new SourceRepository(deps.db, new SecretCodec(deps.keyring));
    this.guard = deps.guard;
    this.files = deps.files;
  }

  async send(input: SendInput): Promise<SentRequest> {
    const { spec, env } = input;
    const source = await this.sourceOf(input.apiId);
    const known = new KnownSecrets();
    const empty = { method: spec.method, url: spec.url, headers: {} };
    const fail = (failure: HttpError, warnings: string[] = []): SentRequest => ({
      request: empty,
      response: null,
      view: null,
      error: failure.message,
      failure,
      durationMs: 0,
      warnings,
      curl: toCurl(empty),
      known,
    });

    // This environment's settings for the request's API, if it has any.
    const row = source ? env?.apis.find((a) => a.sourceId === source.id) : undefined;
    // Values: the source's, then the environment's (its web apps among them), then its settings
    // for this API, then the extra layers on top.
    const extra = Object.entries(input.extraVars ?? {}).map(([name, value]) => ({
      v: { name, value, secret: input.secretVars?.has(name) ?? false },
      from: 'run' as const,
    }));
    const layers = [
      ...(source?.sourceVariables ?? []).map((v) => ({ v, from: 'source' as const })),
      ...(env?.variables ?? []).map((v) => ({ v, from: 'environment' as const })),
      ...(env?.webApps ?? []).map((w) => ({
        v: { name: w.name, value: w.url, secret: false },
        from: 'environment' as const,
      })),
      ...(row?.variables ?? []).map((v) => ({ v, from: 'row' as const })),
      ...extra,
    ];
    const ctx: Record<string, string> = {};
    const sourceCtx: Record<string, string> = {};
    const secretNames = new Set<string>();
    // Which record a variable's value came from, so its secret goes only to that record's hosts.
    const origin = new Map<string, 'source' | 'environment' | 'row' | 'run'>();
    for (const { v, from } of layers) {
      ctx[v.name] = v.value;
      if (from === 'source') sourceCtx[v.name] = v.value;
      origin.set(v.name, from);
      if (isSecretVariable(v)) secretNames.add(v.name);
      else secretNames.delete(v.name);
    }
    known.registerDeclared(layers.filter(({ v }) => isSecretVariable(v)).map(({ v }) => v.value));
    const { ctx: safeCtx, markers } = protectSecretVariables(ctx, (name) => secretNames.has(name));

    const rawUrl = interpolateString(spec.url, safeCtx).trim();
    const { base } = resolveBaseUrl(env, source);
    let url: string;
    if (/^[a-z][a-z0-9+.-]*:/i.test(rawUrl)) url = rawUrl;
    else {
      if (!base) {
        const why = !source
          ? NO_BASE
          : env
            ? NO_BASE_FOR(source.name, env.name)
            : NO_ENV_FOR(source.name);
        return fail(new HttpError(400, 'VALIDATION_FAILED', why));
      }
      url = joinUrl(interpolateString(base, safeCtx), rawUrl);
    }
    url = withQuery(url, interpolate(spec.query, safeCtx));

    const rawDefaults = mergeHeaders(
      source?.sourceDefaultHeaders,
      env?.defaultHeaders,
      row?.defaultHeaders,
    );
    // Each record's credentials go only to that record's hosts. Otherwise anyone who can create an
    // environment could point it at their own server and receive an imported API's token.
    const environmentHosts = env
      ? credentialHostsFor({
          environment: {
            baseUrl: env.baseUrl,
            serviceUrls: [...env.apis.map((a) => a.baseUrl), ...env.webApps.map((w) => w.url)],
            trustedHosts: env.trustedHosts,
          },
          vars: ctx,
        })
      : undefined;
    // The settings for this API are a record of their own: their credentials go to that API's URL
    // in this environment (or, when they have none, wherever its requests go) and nowhere else.
    const rowHosts = row
      ? credentialHostsFor({ apiRow: { baseUrl: row.baseUrl || base }, vars: ctx })
      : undefined;
    const sourceHosts = source
      ? credentialHostsFor({
          source: {
            serviceBaseUrl: source.serviceBaseUrl,
            detectedBaseUrl: source.detectedBaseUrl,
          },
          vars: sourceCtx,
        })
      : undefined;
    const guardedSource = guardDefaultCredentials(
      url,
      interpolate(source?.sourceDefaultHeaders, safeCtx),
      sourceHosts,
      'API',
    );
    const guardedEnv = guardDefaultCredentials(
      url,
      interpolate(env?.defaultHeaders, safeCtx),
      environmentHosts,
    );
    const guardedRow = guardDefaultCredentials(
      url,
      interpolate(row?.defaultHeaders, safeCtx),
      rowHosts,
    );
    const outcome = applySecretMarkers(
      {
        url,
        headers: mergeHeaders(
          guardedSource.defaults,
          guardedEnv.defaults,
          guardedRow.defaults,
          interpolate(spec.headers, safeCtx),
        ),
        body: spec.body === undefined ? undefined : interpolateString(spec.body, safeCtx),
        pathParams: interpolate(spec.pathParams, safeCtx),
        form: spec.form && {
          fields: spec.form.fields.map((f) => ({
            name: f.name,
            value: interpolateString(f.value, safeCtx),
          })),
          files: spec.form.files,
        },
      },
      markers,
      {
        credentialHosts: (name) => {
          const from = origin.get(name);
          return from === 'source' ? sourceHosts : from === 'row' ? rowHosts : environmentHosts;
        },
      },
    );
    const sent = outcome.request;
    known.register(outcome.sent);
    known.register(
      Object.entries(mergeHeaders(interpolate(rawDefaults, ctx), spec.headers))
        .filter(([k]) => !isBenignHeaderName(k))
        .flatMap(([, v]) => v.split(/\s+/)),
    );
    const path = withPathParams(sent.url, sent.pathParams);
    const request: RunStepRequest = {
      method: spec.method,
      url: path.url,
      headers: sent.headers,
      ...(sent.body !== undefined ? { body: sent.body } : {}),
    };
    // A form goes out as multipart; the step keeps a readable summary, never the file bytes.
    let wireBody: string | Buffer | undefined = request.body;
    if (sent.form) {
      try {
        const multipart = await buildMultipart(sent.form, this.files);
        request.headers = {
          ...Object.fromEntries(
            Object.entries(sent.headers).filter(([k]) => k.toLowerCase() !== 'content-type'),
          ),
          'Content-Type': multipart.contentType,
        };
        request.body = multipart.display;
        request.form = multipart.shown;
        wireBody = multipart.body;
      } catch (err) {
        if (!(err instanceof HttpError)) throw err;
        request.form = {
          fields: sent.form.fields,
          files: sent.form.files.map(({ field, filename, contentType, sizeBytes }) => ({
            field,
            filename,
            contentType,
            sizeBytes,
          })),
        };
        return { ...fail(err), request, curl: toCurl(request) };
      }
    }
    for (const [name, value] of Object.entries(sent.headers)) {
      if (/[\r\n]/.test(value)) {
        return fail(
          new HttpError(
            400,
            'VALIDATION_FAILED',
            `Header "${name}" would contain a line break once its variables are filled in.`,
          ),
        );
      }
    }

    const warnings = [
      ...unresolvedWarning(
        findUnresolved(
          [
            spec.url,
            spec.query,
            spec.headers,
            spec.body,
            spec.pathParams,
            spec.form?.fields.map((f) => f.value),
            rawDefaults,
          ],
          ctx,
        ),
      ),
      ...guardedSource.warnings,
      ...guardedEnv.warnings,
      ...guardedRow.warnings,
      ...outcome.warnings,
      ...path.warnings,
    ];

    const maxBytes = this.guard.maxResponseBytes;
    const started = performance.now();
    let res: GuardedResponse;
    try {
      res = await guardedRequest(this.guard, request.url, {
        method: spec.method,
        headers: request.headers,
        ...(wireBody !== undefined ? { body: wireBody } : {}),
        timeoutMs: input.timeoutMs ?? env?.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS,
        maxBytes,
        overflow: 'truncate',
        insecureTls: env?.allowInsecureTls ?? false,
        ...(input.signal ? { signal: input.signal } : {}),
      });
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      return {
        ...fail(err, warnings),
        request,
        curl: toCurl(request),
        durationMs: Math.round(performance.now() - started),
      };
    }
    const durationMs = Math.round(performance.now() - started);
    if (res.truncated) {
      warnings.push(`The response was cut at ${formatBytes(maxBytes)} (RUNVEY_MAX_RESPONSE_MB).`);
    }
    return {
      request,
      response: res,
      view: responseView(res, durationMs),
      error: null,
      failure: null,
      durationMs,
      warnings,
      curl: toCurl(request),
      known,
    };
  }

  private async sourceOf(apiId: string | null | undefined): Promise<SourceRow | undefined> {
    if (!apiId) return undefined;
    const def = await this.definitions.findById(apiId);
    return def ? this.sources.findDecrypted(def.sourceId) : undefined;
  }
}
