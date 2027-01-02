import type { GenerateTestsProposal } from '@runvey/contracts';
import { notFound } from '../../errors.ts';
import { DefinitionRepository } from '../../repositories/definition-repository.ts';
import { EnvironmentRepository } from '../../repositories/environment-repository.ts';
import { SecretCodec } from '../../repositories/secret-codec.ts';
import { TestCaseRepository } from '../../repositories/test-repositories.ts';
import { BODY_BYTES, bound } from '../bounds.ts';
import { untrusted } from '../delimit.ts';
import type { ContextDeps } from './deps.ts';
import type { BuiltContext } from './format.ts';

export async function generateTestsContext(
  deps: ContextDeps,
  subject: { apiId: string; operationId: string },
): Promise<BuiltContext<GenerateTestsProposal>> {
  const def = await new DefinitionRepository(deps.db).findById(subject.apiId);
  if (!def) throw notFound('No such API.');
  const operation = {
    method: def.method,
    path: def.path,
    operationId: def.operationId ?? subject.operationId,
    summary: def.summary,
    description: def.description,
    parameters: def.parameters,
    requestBody: def.requestBody,
    responses: def.responses,
  };
  const envs = await new EnvironmentRepository(
    deps.db,
    new SecretCodec(deps.keyring),
  ).listDecrypted();
  const variables = [
    ...new Set(
      envs.flatMap((e) => [...e.variables.map((v) => v.name), ...e.webApps.map((w) => w.name)]),
    ),
  ];
  const existing = (await new TestCaseRepository(deps.db).list())
    .filter((t) => t.apiId === def.id)
    .map((t) => t.name);
  return {
    subjectKind: 'api',
    subjectId: def.id,
    context: [
      untrusted('operation', bound(JSON.stringify(operation, null, 1), BODY_BYTES * 2)),
      `Environment variables available as {{name}}: ${variables.length ? variables.join(', ') : 'none'}.`,
      `Tests that already exist for this endpoint: ${existing.length ? existing.map((n) => `"${n}"`).join(', ') : 'none'}.`,
    ].join('\n\n'),
  };
}
