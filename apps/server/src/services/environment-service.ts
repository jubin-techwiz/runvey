import type {
  CreateEnvironmentRequest,
  Environment,
  EnvironmentList,
  UpdateEnvironmentRequest,
} from '@runvey/contracts';
import type { AuditSink } from '../auth/audit.ts';
import { requireWorkspace } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';
import { badRequest, conflict, notFound, preconditionFailed } from '../errors.ts';
import {
  EnvironmentRepository,
  type EnvironmentRow,
} from '../repositories/environment-repository.ts';
import { PreferenceRepository } from '../repositories/preference-repository.ts';
import { SecretCodec } from '../repositories/secret-codec.ts';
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

// What the browser sees: every secret masked.
export function toEnvironment(row: EnvironmentRow): Environment {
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
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// Whether the API would hide anything in it: then its destinations are guarded.
const holdsSecrets = (row: EnvironmentRow) => {
  const shown = toEnvironment(row);
  return (
    shown.variables.some((v) => v.value === MASK) ||
    Object.values(shown.defaultHeaders).includes(MASK)
  );
};

// Where an environment sends its credentials, both as written and with its variables filled in:
// a base URL of https://{{host}} moves when the variable host changes.
const STALE =
  'Someone saved this environment after you opened it. Reload it to see their changes, then make yours again.';

const destinations = (e: {
  baseUrl?: string | null | undefined;
  trustedHosts?: readonly string[] | undefined;
  variables: ReadonlyArray<{ name: string; value: string }>;
}) => {
  const vars = Object.fromEntries(e.variables.map((v) => [v.name, v.value]));
  const hosts = e.trustedHosts ? [...e.trustedHosts].sort() : [];
  return {
    baseUrl: e.baseUrl ?? null,
    trustedHosts: hosts,
    resolved: [e.baseUrl ?? '', ...hosts].map((h) => interpolateString(h, vars)),
  };
};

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
  private readonly repo: EnvironmentRepository;
  private readonly preferences: PreferenceRepository;
  private readonly audit: AuditSink;

  constructor(db: Db, keyring: Keyring, audit: AuditSink) {
    this.repo = new EnvironmentRepository(db, new SecretCodec(keyring));
    this.preferences = new PreferenceRepository(db);
    this.audit = audit;
  }

  async list(): Promise<EnvironmentList> {
    return { environments: (await this.repo.listDecrypted()).map(toEnvironment) };
  }

  async get(id: string): Promise<Environment> {
    return toEnvironment(await this.require(id));
  }

  // The decrypted environment, for sending requests. Never return this to a client.
  async forUse(id: string): Promise<EnvironmentRow> {
    return this.require(id);
  }

  async create(input: CreateEnvironmentRequest): Promise<Environment> {
    assertTrustedHosts(input.trustedHosts);
    if ((await this.repo.findAll()).length >= MAX_ENVIRONMENTS) {
      throw badRequest(`A workspace can have at most ${MAX_ENVIRONMENTS} environments.`);
    }
    const values = {
      ...input,
      variables: restoreVariables(input.variables, []),
      defaultHeaders: restoreHeaderMap(input.defaultHeaders, {}),
    };
    const row = await this.unique(() => this.repo.create(values));
    this.record('environment.created', row.id);
    return toEnvironment(row);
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
    assertMayRedirectCredentials(
      requireWorkspace().role,
      holdsSecrets(stored),
      destinations(stored),
      destinations({
        baseUrl: input.baseUrl === undefined ? stored.baseUrl : input.baseUrl,
        trustedHosts: input.trustedHosts ?? stored.trustedHosts,
        variables: variables ?? stored.variables,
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
    // The version is checked again in the update itself, so two saves at once can't both win.
    const row = await this.unique(() => this.repo.change(id, patch, expected));
    if (!row) throw expected ? preconditionFailed(STALE) : notFound('No such environment.');
    this.record('environment.updated', id);
    return toEnvironment(row);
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
    assertMayRedirectCredentials(
      requireWorkspace().role,
      holdsSecrets(stored),
      destinations(stored),
      destinations({ ...stored, variables }),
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
