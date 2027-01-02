import { runInWorkspace } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';
import {
  EnvironmentApiRepository,
  EnvironmentRepository,
} from '../repositories/environment-repository.ts';
import { SecretCodec } from '../repositories/secret-codec.ts';
import { SourceRepository } from '../repositories/source-repository.ts';
import type { Keyring } from '../security/encryption.ts';
import { KnownSecrets } from '../security/known-secrets.ts';
import { isSensitiveName } from '../security/redact.ts';
import { isSecretVariable, type Variable } from '../security/secret-fields.ts';

type Holder = { variables: readonly Variable[]; headers: Record<string, string> };

function registerHolder(known: KnownSecrets, h: Holder) {
  known.registerDeclared(h.variables.filter(isSecretVariable).map((v) => v.value));
  const headers = Object.entries(h.headers);
  known.registerDeclared(headers.filter(([name]) => isSensitiveName(name)).map(([, v]) => v));
  // A header under an ordinary name is masked too when its value looks like a secret.
  known.register(headers.map(([, v]) => v));
}

// Every secret value the workspace stores (environments, their per-API settings, imported
// sources), so a prompt can be scrubbed of them wherever they turn up.
export async function workspaceSecrets(
  db: Db,
  keyring: Keyring,
  workspaceId: string,
): Promise<KnownSecrets> {
  const codec = new SecretCodec(keyring);
  // Uncapped: a prompt must be scrubbed of every secret the workspace stores.
  const known = new KnownSecrets({ maxValues: null });
  await runInWorkspace(
    { workspaceId, role: 'viewer', actor: { kind: 'system', name: 'ai-redaction' } },
    async () => {
      const envs = await new EnvironmentRepository(db, codec).listDecrypted();
      for (const e of envs)
        registerHolder(known, { variables: e.variables, headers: e.defaultHeaders });
      const perApi = await new EnvironmentApiRepository(db, codec).listFor(envs.map((e) => e.id));
      for (const a of perApi)
        registerHolder(known, { variables: a.variables, headers: a.defaultHeaders });
      for (const s of await new SourceRepository(db, codec).listDecrypted()) {
        registerHolder(known, { variables: s.sourceVariables, headers: s.sourceDefaultHeaders });
      }
    },
  );
  return known;
}
