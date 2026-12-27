import type { TryRequest, TryResponse } from '@runvey/contracts';
import type { Db } from '../db/client.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { DefinitionRepository } from '../repositories/definition-repository.ts';
import type { EnvironmentRow } from '../repositories/environment-repository.ts';
import { SecretCodec } from '../repositories/secret-codec.ts';
import { SourceRepository, type SourceRow } from '../repositories/source-repository.ts';
import { credentialHostsFor, guardDefaultCredentials } from '../security/credential-hosts.ts';
import type { Keyring } from '../security/encryption.ts';
import { formatBytes, guardedRequest } from '../security/guarded-http.ts';
import { KnownSecrets } from '../security/known-secrets.ts';
import type { NetGuard } from '../security/net-guard.ts';
import { isBenignHeaderName, isSecretVariable } from '../security/secret-fields.ts';
import { applySecretMarkers, protectSecretVariables } from '../security/secret-interpolation.ts';
import {
  findUnresolved,
  interpolate,
  interpolateString,
  unresolvedWarning,
} from '../util/interpolate.ts';
import { trimTrailingSlashes } from '../util/text.ts';
import type { EnvironmentService } from './environment-service.ts';

const DEFAULT_TIMEOUT_MS = 30_000;
const PRODUCTION = 'This is a production environment. Confirm to send the request.';
const NO_BASE = 'Choose an environment with a base URL, or enter a full URL.';
const TEXTUAL =
  /^(text\/|application\/(json|xml|javascript|ecmascript|x-www-form-urlencoded|ya?ml|x-yaml|graphql|x-ndjson)|application\/[\w.+-]+\+(json|xml))/i;

type Headers = Record<string, string>;

// Later layers win, matching names case-insensitively; a blank value never replaces a real one
// (a blank row is usually an unfilled "add header" row).
function mergeHeaders(...layers: Array<Headers | undefined>): Headers {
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

const flatHeaders = (h: Record<string, string | string[] | undefined>): Headers =>
  Object.fromEntries(
    Object.entries(h)
      .filter((e): e is [string, string | string[]] => e[1] !== undefined)
      .map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v]),
  );

// One request from the playground: the environment's variables and default headers (and the
// endpoint's source's, when apiId names one) are applied, credentials go only to the hosts they
// belong to, and every secret that was used is masked out of what comes back.
export class TryService {
  private readonly environments: EnvironmentService;
  private readonly definitions: DefinitionRepository;
  private readonly sources: SourceRepository;
  private readonly guard: NetGuard;

  constructor(deps: {
    db: Db;
    keyring: Keyring;
    guard: NetGuard;
    environments: EnvironmentService;
  }) {
    this.environments = deps.environments;
    this.definitions = new DefinitionRepository(deps.db);
    this.sources = new SourceRepository(deps.db, new SecretCodec(deps.keyring));
    this.guard = deps.guard;
  }

  async send(userId: string, input: TryRequest): Promise<TryResponse> {
    const environmentId =
      input.environmentId === undefined
        ? await this.environments.selected(userId)
        : input.environmentId;
    const env: EnvironmentRow | undefined = environmentId
      ? await this.environments.forUse(environmentId)
      : undefined;
    if (env?.protected && !input.confirmProduction) throw conflict(PRODUCTION);
    const source = await this.sourceOf(input.apiId);

    // Values: the source's, then the environment's on top.
    const layers = [
      ...(source?.sourceVariables ?? []).map((v) => ({ v, from: 'source' as const })),
      ...(env?.variables ?? []).map((v) => ({ v, from: 'environment' as const })),
    ];
    const ctx: Record<string, string> = {};
    const sourceCtx: Record<string, string> = {};
    const secretNames = new Set<string>();
    // Which record a variable's value came from, so its secret goes only to that record's hosts.
    const origin = new Map<string, 'source' | 'environment'>();
    for (const { v, from } of layers) {
      ctx[v.name] = v.value;
      if (from === 'source') sourceCtx[v.name] = v.value;
      origin.set(v.name, from);
      if (isSecretVariable(v)) secretNames.add(v.name);
      else secretNames.delete(v.name);
    }
    const { ctx: safeCtx, markers } = protectSecretVariables(ctx, (name) => secretNames.has(name));

    const rawUrl = interpolateString(input.url, safeCtx).trim();
    let url: string;
    if (/^[a-z][a-z0-9+.-]*:/i.test(rawUrl)) url = rawUrl;
    else {
      const base = env?.baseUrl || source?.serviceBaseUrl || source?.detectedBaseUrl || '';
      if (!base) throw badRequest(NO_BASE);
      url = joinUrl(interpolateString(base, safeCtx), rawUrl);
    }
    url = withQuery(url, interpolate(input.query, safeCtx));

    const rawDefaults = mergeHeaders(source?.sourceDefaultHeaders, env?.defaultHeaders);
    // Each record's credentials go only to that record's hosts. Otherwise anyone who can create an
    // environment could point it at their own server and receive an imported API's token.
    const environmentHosts = env
      ? credentialHostsFor({
          environment: { baseUrl: env.baseUrl, trustedHosts: env.trustedHosts },
          vars: ctx,
        })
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
    const outcome = applySecretMarkers(
      {
        url,
        headers: mergeHeaders(
          guardedSource.defaults,
          guardedEnv.defaults,
          interpolate(input.headers, safeCtx),
        ),
        body: input.body === undefined ? undefined : interpolateString(input.body, safeCtx),
      },
      markers,
      {
        credentialHosts: (name) => (origin.get(name) === 'source' ? sourceHosts : environmentHosts),
      },
    );
    const sent = outcome.request;
    for (const [name, value] of Object.entries(sent.headers)) {
      if (/[\r\n]/.test(value)) {
        throw badRequest(
          `Header "${name}" would contain a line break once its variables are filled in.`,
        );
      }
    }

    const warnings = [
      ...unresolvedWarning(
        findUnresolved([input.url, input.query, input.headers, input.body, rawDefaults], ctx),
      ),
      ...guardedSource.warnings,
      ...guardedEnv.warnings,
      ...outcome.warnings,
    ];

    const maxBytes = this.guard.maxResponseBytes;
    const started = performance.now();
    const res = await guardedRequest(this.guard, sent.url, {
      method: input.method,
      headers: sent.headers,
      ...(sent.body !== undefined ? { body: sent.body } : {}),
      timeoutMs: env?.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxBytes,
      overflow: 'truncate',
      insecureTls: env?.allowInsecureTls ?? false,
    });
    const durationMs = Math.round(performance.now() - started);
    if (res.truncated) {
      warnings.push(`The response was cut at ${formatBytes(maxBytes)} (RUNVEY_MAX_RESPONSE_MB).`);
    }

    const contentType = res.headers['content-type'];
    const textual = !contentType || TEXTUAL.test(contentType);
    const known = new KnownSecrets();
    known.register(outcome.sent);
    known.register(layers.filter(({ v }) => secretNames.has(v.name)).map(({ v }) => v.value));
    known.register(
      Object.entries(mergeHeaders(interpolate(rawDefaults, ctx), input.headers))
        .filter(([k]) => !isBenignHeaderName(k))
        .flatMap(([, v]) => v.split(/\s+/)),
    );
    return known.mask<TryResponse>({
      status: res.status,
      statusText: res.statusMessage,
      headers: flatHeaders(res.headers),
      body: res.body.toString(textual ? 'utf8' : 'base64'),
      bodyEncoding: textual ? 'text' : 'base64',
      durationMs,
      sizeBytes: res.body.length,
      truncated: res.truncated,
      request: { method: input.method, url: sent.url, headers: sent.headers },
      environmentId: env?.id ?? null,
      warnings,
    });
  }

  private async sourceOf(apiId: string | undefined): Promise<SourceRow | undefined> {
    if (!apiId) return undefined;
    const def = await this.definitions.findById(apiId);
    if (!def) throw notFound('No such API.');
    return this.sources.findDecrypted(def.sourceId);
  }
}
