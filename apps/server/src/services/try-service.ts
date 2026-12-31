import { PRODUCTION_CONFIRM, type TryRequest, type TryResponse } from '@runvey/contracts';
import type { Db } from '../db/client.ts';
import { conflict, notFound } from '../errors.ts';
import type { RequestFileReader } from '../execution/multipart.ts';
import { RequestRunner } from '../execution/request-runner.ts';
import { DefinitionRepository } from '../repositories/definition-repository.ts';
import type { EnvironmentRow } from '../repositories/environment-repository.ts';
import type { Keyring } from '../security/encryption.ts';
import type { NetGuard } from '../security/net-guard.ts';
import type { EnvironmentService } from './environment-service.ts';

export { PRODUCTION_CONFIRM };

// One request from the playground: which environment, the production check, then the shared
// request pipeline (RequestRunner). Every secret that was used is masked out of what comes back.
export class TryService {
  private readonly environments: EnvironmentService;
  private readonly definitions: DefinitionRepository;
  private readonly runner: RequestRunner;

  constructor(deps: {
    db: Db;
    keyring: Keyring;
    guard: NetGuard;
    environments: EnvironmentService;
    files?: RequestFileReader;
  }) {
    this.environments = deps.environments;
    this.definitions = new DefinitionRepository(deps.db);
    this.runner = new RequestRunner(deps);
  }

  async send(userId: string, input: TryRequest): Promise<TryResponse> {
    const environmentId =
      input.environmentId === undefined
        ? await this.environments.selected(userId)
        : input.environmentId;
    const env: EnvironmentRow | undefined = environmentId
      ? await this.environments.forUse(environmentId)
      : undefined;
    if (env?.protected && !input.confirmProduction) throw conflict(PRODUCTION_CONFIRM);
    if (input.apiId && !(await this.definitions.findById(input.apiId))) {
      throw notFound('No such API.');
    }

    const sent = await this.runner.send({
      spec: {
        method: input.method,
        url: input.url,
        pathParams: input.pathParams,
        query: input.query,
        headers: input.headers,
        ...(input.body !== undefined ? { body: input.body } : {}),
      },
      apiId: input.apiId,
      env,
    });
    if (sent.failure || !sent.view) throw sent.failure;
    const { view } = sent;
    return sent.known.mask<TryResponse>({
      status: view.status,
      statusText: view.statusText,
      headers: view.headers,
      body: view.body,
      bodyEncoding: view.bodyEncoding,
      durationMs: view.durationMs,
      sizeBytes: view.sizeBytes,
      truncated: view.truncated,
      request: { method: input.method, url: sent.request.url, headers: sent.request.headers },
      environmentId: env?.id ?? null,
      warnings: sent.warnings,
    });
  }
}
