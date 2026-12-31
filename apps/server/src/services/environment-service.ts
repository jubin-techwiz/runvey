import type {
  CreateEnvironmentRequest,
  Environment,
  EnvironmentApiInput,
  EnvironmentList,
  UpdateEnvironmentRequest,
  WebApp,
} from '@runvey/contracts';
import type { AuditSink } from '../auth/audit.ts';
import { requireWorkspace } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';
import { badRequest, conflict, notFound, preconditionFailed } from '../errors.ts';
import {
  EnvironmentApiRepository,
  type EnvironmentApiRow,
  type EnvironmentApiValues,
  EnvironmentRepository,
  type EnvironmentRow,
} from '../repositories/environment-repository.ts';
import { PreferenceRepository } from '../repositories/preference-repository.ts';
import { SecretCodec } from '../repositories/secret-codec.ts';
import { SourceRepository } from '../repositories/source-repository.ts';
import { isUniqueViolation } from '../repositories/user-repository.ts';
import { parsePattern } from '../security/credential-hosts.ts';
import type { Keyring } from '../security/encryption.ts';
import {
  assertMayRedirectCredentials,
  MASK,
  maskHeaderMap,
  maskVariables,
  restoreHeaderMap,
  restoreVariables,
} from '../security/secret-fields.ts';
import { interpolateString } from '../util/interpolate.ts';

const MAX_ENVIRONMENTS = 100;
const DUPLICATE = 'An environment with this name already exists.';

// An environment as runs use it: decrypted, with its settings for each API. Never send to a client.
export type RunEnvironment = EnvironmentRow & { apis: EnvironmentApiRow[] };

// What the browser sees: every secret masked. API rows are sorted by the API's name.
export function toEnvironment(
  row: EnvironmentRow,
  apis: readonly EnvironmentApiRow[] = [],
  sourceNames: ReadonlyMap<string, string> = new Map(),
): Environment {
  const named = apis
    .map((a) => ({
      sourceId: a.sourceId,
      sourceName: sourceNames.get(a.sourceId) ?? '',
      baseUrl: a.baseUrl,
      defaultHeaders: maskHeaderMap(a.defaultHeaders),
      variables: maskVariables(a.variables),
    }))
    .sort((a, b) => a.sourceName.localeCompare(b.sourceName));
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.baseUrl,
    variables: maskVariables(row.variables),
    defaultHeaders: maskHeaderMap(row.defaultHeaders),
    requestTimeoutMs: row.requestTimeoutMs,
    allowInsecureTls: row.allowInsecureTls,
    trustedHosts: row.trustedHosts,
    protected: row.protected,
    apis: named,
    webApps: row.webApps,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// Whether the API would hide anything in it: then its destinations are guarded.
const holdsSecrets = (row: EnvironmentRow, apis: readonly EnvironmentApiRow[]) => {
  const shown = toEnvironment(row, apis);
  const masked = (e: { variables: { value: string }[]; defaultHeaders: Record<string, string> }) =>
    e.variables.some((v) => v.value === MASK) || Object.values(e.defaultHeaders).includes(MASK);
  return masked(shown) || shown.apis.some(masked);
};

// Where an environment sends its credentials, both as written and with its variables filled in:
// a base URL of https://{{host}} moves when the variable host changes.
const STALE =
  'Someone saved this environment after you opened it. Reload it to see their changes, then make yours again.';

// Per-API base URLs and web app URLs are destinations too.
const destinations = (e: {
  baseUrl?: string | null | undefined;
  trustedHosts?: readonly string[] | undefined;
  variables: ReadonlyArray<{ name: string; value: string }>;
  apis: ReadonlyArray<{ sourceId: string; baseUrl: string }>;
  webApps: readonly WebApp[];
}) => {
  const vars = Object.fromEntries(e.variables.map((v) => [v.name, v.value]));
  const hosts = e.trustedHosts ? [...e.trustedHosts].sort() : [];
  const apiUrls = e.apis
    .filter((a) => a.baseUrl !== '')
    .map((a) => `${a.sourceId} ${a.baseUrl}`)
    .sort();
  const appUrls = e.webApps.map((w) => w.url).sort();
  return {
    baseUrl: e.baseUrl ?? null,
    trustedHosts: hosts,
    apis: apiUrls,
    webApps: appUrls,
    resolved: [e.baseUrl ?? '', ...hosts, ...e.apis.map((a) => a.baseUrl), ...appUrls].map((h) =>
      interpolateString(h, vars),
    ),
  };
};

// A web app is a variable at the environment's layer, so no variable here may share its name.
function assertNoWebAppClash(
  webApps: readonly WebApp[],
  variables: ReadonlyArray<{ name: string }>,
  apis: ReadonlyArray<{ variables: ReadonlyArray<{ name: string }> }>,
) {
  const apps = new Set(webApps.map((w) => w.name.toLowerCase()));
  const clash = [...variables, ...apis.flatMap((a) => a.variables)].find((v) =>
    apps.has(v.name.toLowerCase()),
  );
  if (clash) throw badRequest(`A variable and a web app can't both be called ${clash.name}.`);
}

function assertTrustedHosts(hosts: readonly string[] | undefined) {
  const bad = hosts?.find((h) => !parsePattern(h));
  if (bad !== undefined) throw badRequest(`"${bad}" is not a host name, host:port or URL.`);
}

// Environments of the current workspace and each person's selected environment. Credentials are
// write-only: responses mask them, *** sent back keeps the saved value, and only workspace admins
// may change where an environment holding credentials sends them.
// The most variables an environment holds (the contract's limit).
const MAX_VARIABLES = 200;

export class EnvironmentService {
  private readonly db: Db;
  private readonly repo: EnvironmentRepository;
  private readonly apis: EnvironmentApiRepository;
  private readonly sources: SourceRepository;
  private readonly preferences: PreferenceRepository;
  private readonly audit: AuditSink;

  constructor(db: Db, keyring: Keyring, audit: AuditSink) {
    const codec = new SecretCodec(keyring);
    this.db = db;
    this.repo = new EnvironmentRepository(db, codec);
    this.apis = new EnvironmentApiRepository(db, codec);
    this.sources = new SourceRepository(db, codec);
    this.preferences = new PreferenceRepository(db);
    this.audit = audit;
  }

  async list(): Promise<EnvironmentList> {
    const rows = await this.repo.listDecrypted();
    const apis = await this.apis.listFor(rows.map((r) => r.id));
    const names = await this.sourceNames();
    return {
      environments: rows.map((r) =>
        toEnvironment(
          r,
          apis.filter((a) => a.environmentId === r.id),
          names,
        ),
      ),
    };
  }

  async get(id: string): Promise<Environment> {
    const row = await this.require(id);
    return toEnvironment(row, await this.apis.listFor([id]), await this.sourceNames());
  }

  // The decrypted environment, for sending requests. Never return this to a client.
  async forUse(id: string): Promise<RunEnvironment> {
    const row = await this.require(id);
    return { ...row, apis: await this.apis.listFor([id]) };
  }

  async create(input: CreateEnvironmentRequest): Promise<Environment> {
    assertTrustedHosts(input.trustedHosts);
    if ((await this.repo.findAll()).length >= MAX_ENVIRONMENTS) {
      throw badRequest(`A workspace can have at most ${MAX_ENVIRONMENTS} environments.`);
    }
    const { apis: apiInput, ...rest } = input;
    const values = {
      ...rest,
      variables: restoreVariables(input.variables, []),
      defaultHeaders: restoreHeaderMap(input.defaultHeaders, {}),
    };
    const names = await this.sourceNames();
    const apis = this.restoreApis(apiInput, [], names);
    assertNoWebAppClash(values.webApps, values.variables, apis);
    const row = await this.unique(() =>
      this.db.transaction(async (tx) => {
        const created = await this.repo.on(tx).create(values);
        await this.apis.on(tx).replaceFor(created.id, apis);
        return created;
      }),
    );
    this.record('environment.created', row.id);
    return toEnvironment(row, await this.apis.listFor([row.id]), names);
  }

  async update(id: string, input: UpdateEnvironmentRequest): Promise<Environment> {
    const stored = await this.require(id);
    const expected = input.expectedUpdatedAt ? new Date(input.expectedUpdatedAt) : undefined;
    if (expected && expected.getTime() !== stored.updatedAt.getTime())
      throw preconditionFailed(STALE);
    assertTrustedHosts(input.trustedHosts);
    const variables =
      input.variables === undefined
        ? undefined
        : restoreVariables(input.variables, stored.variables);
    const storedApis = await this.apis.listFor([id]);
    const names = await this.sourceNames();
    const apis =
      input.apis === undefined ? undefined : this.restoreApis(input.apis, storedApis, names);
    const webApps = input.webApps ?? stored.webApps;
    assertNoWebAppClash(webApps, variables ?? stored.variables, apis ?? storedApis);
    assertMayRedirectCredentials(
      requireWorkspace().role,
      holdsSecrets(stored, storedApis),
      destinations({ ...stored, apis: storedApis }),
      destinations({
        baseUrl: input.baseUrl === undefined ? stored.baseUrl : input.baseUrl,
        trustedHosts: input.trustedHosts ?? stored.trustedHosts,
        variables: variables ?? stored.variables,
        apis: apis ?? storedApis,
        webApps,
      }),
      'environment',
    );
    const patch: Partial<EnvironmentRow> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.baseUrl !== undefined) patch.baseUrl = input.baseUrl;
    if (variables !== undefined) patch.variables = variables;
    if (input.defaultHeaders !== undefined) {
      patch.defaultHeaders = restoreHeaderMap(input.defaultHeaders, stored.defaultHeaders);
    }
    if (input.requestTimeoutMs !== undefined) patch.requestTimeoutMs = input.requestTimeoutMs;
    if (input.allowInsecureTls !== undefined) patch.allowInsecureTls = input.allowInsecureTls;
    if (input.trustedHosts !== undefined) patch.trustedHosts = input.trustedHosts;
    if (input.protected !== undefined) patch.protected = input.protected;
    if (input.webApps !== undefined) patch.webApps = input.webApps;
    // The version is checked again in the update itself, so two saves at once can't both win.
    const row = await this.unique(() =>
      this.db.transaction(async (tx) => {
        const changed = await this.repo.on(tx).change(id, patch, expected);
        if (changed && apis) await this.apis.on(tx).replaceFor(id, apis);
        return changed;
      }),
    );
    if (!row) throw expected ? preconditionFailed(STALE) : notFound('No such environment.');
    this.record('environment.updated', id);
    return toEnvironment(row, await this.apis.listFor([id]), names);
  }

  private async sourceNames(): Promise<Map<string, string>> {
    return new Map((await this.sources.findAll()).map((s) => [s.id, s.name]));
  }

  // Incoming API rows with *** restored from the saved row for the same API. Every API must be
  // one of this workspace's.
  private restoreApis(
    input: readonly EnvironmentApiInput[],
    stored: readonly EnvironmentApiRow[],
    names: ReadonlyMap<string, string>,
  ): EnvironmentApiValues[] {
    return input.map((a) => {
      if (!names.has(a.sourceId)) throw badRequest('No such API in this workspace.');
      const before = stored.find((s) => s.sourceId === a.sourceId);
      return {
        sourceId: a.sourceId,
        baseUrl: a.baseUrl ?? '',
        variables: restoreVariables(
          (a.variables ?? []).map((v) => ({ ...v, secret: v.secret ?? false })),
          before?.variables ?? [],
        ),
        defaultHeaders: restoreHeaderMap(a.defaultHeaders ?? {}, before?.defaultHeaders ?? {}),
      };
    });
  }

  // Adds secret variables; a name the environment already defines keeps its value.
  async addSecrets(
    id: string,
    values: { name: string; value: string }[],
  ): Promise<{ saved: string[]; kept: string[] }> {
    const stored = await this.require(id);
    const defined = new Set(stored.variables.map((v) => v.name));
    const added = values.filter((v) => !defined.has(v.name));
    const kept = values.filter((v) => defined.has(v.name)).map((v) => v.name);
    if (added.length === 0) return { saved: [], kept };
    const variables = [
      ...stored.variables,
      ...added.map((v) => ({ name: v.name, value: v.value, secret: true })),
    ];
    if (variables.length > MAX_VARIABLES) {
      throw badRequest(`An environment can have at most ${MAX_VARIABLES} variables.`);
    }
    const storedApis = await this.apis.listFor([id]);
    assertMayRedirectCredentials(
      requireWorkspace().role,
      holdsSecrets(stored, storedApis),
      destinations({ ...stored, apis: storedApis }),
      destinations({ ...stored, apis: storedApis, variables }),
      'environment',
    );
    const row = await this.repo.change(id, { variables });
    if (!row) throw notFound('No such environment.');
    this.record('environment.updated', id);
    return { saved: added.map((v) => v.name), kept };
  }

  async delete(id: string): Promise<void> {
    // The selection that pointed here is cleared by the database (ON DELETE SET NULL).
    if (!(await this.repo.delete(id))) throw notFound('No such environment.');
    this.record('environment.deleted', id);
  }

  async selected(userId: string): Promise<string | null> {
    return this.preferences.selectedEnvironment(userId);
  }

  async select(userId: string, environmentId: string | null): Promise<string | null> {
    if (environmentId !== null) await this.require(environmentId);
    await this.preferences.selectEnvironment(userId, environmentId);
    return environmentId;
  }

  private async require(id: string): Promise<EnvironmentRow> {
    const row = await this.repo.findDecrypted(id);
    if (!row) throw notFound('No such environment.');
    return row;
  }

  private async unique<R>(fn: () => Promise<R>): Promise<R> {
    try {
      return await fn();
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(DUPLICATE);
      throw err;
    }
  }

  private record(type: string, targetId: string) {
    const ctx = requireWorkspace();
    this.audit.record({
      type,
      targetId,
      workspaceId: ctx.workspaceId,
      at: new Date(),
      ...(ctx.userId ? { actorId: ctx.userId } : {}),
    });
  }
}
