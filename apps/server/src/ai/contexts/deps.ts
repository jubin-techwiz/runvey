import type { Db } from '../../db/client.ts';
import type { RecorderService } from '../../recorder/recorder-service.ts';
import type { Keyring } from '../../security/encryption.ts';

// What the builders read. They run inside the request's workspace context, so every repository
// sees only that workspace.
export type ContextDeps = {
  db: Db;
  keyring: Keyring;
  recorder: Pick<RecorderService, 'get' | 'recordedSecrets'>;
};
