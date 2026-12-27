import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DbHandle } from '../db/client.ts';
import { InstanceMetaRepository } from '../repositories/instance-meta-repository.ts';

// AES-256-GCM for secrets stored at rest: environment and API source credentials, later AI keys.
//
// Format: enc:v1:<keyId>:<iv>:<tag>:<ciphertext>, each part base64url.
//   keyId: the first 8 hex characters of SHA-256(key), so a value names the key that made it and a
//          rotated or wrong key is a clear error.
//   AAD:   a context string ("environment:<id>:variables:<name>") that is authenticated but not
//          stored, so a value copied to another record or field no longer decrypts.
//
// Key sources, first match wins:
//   1. RUNVEY_ENCRYPTION_KEY_FILE: a file holding 64 hex characters (preferred; keep it outside the
//      data directory, mode 0400)
//   2. RUNVEY_ENCRYPTION_KEY: 64 hex characters
//   3. <RUNVEY_DATA_DIR>/.encryption-key: read if present, generated once on a fresh install
// A generated key next to the data protects database dumps and backups, not someone who can read
// the data directory too; startup warns about that.
//
// Fail closed: the database records which key encrypted its secrets. If that key is not configured,
// startup stops instead of creating a new key that could never read them. RUNVEY_ENCRYPTION_KEY_PREV
// (comma-separated) keeps retired keys readable during rotation.
//
// Make a key: node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const V1 = 'enc:v1:';
const HEX64 = /^[0-9a-fA-F]{64}$/;
const META_KEY_ID = 'encryption.key_id';
export const GENERATED_KEY_FILE = '.encryption-key';

export class DecryptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DecryptError';
  }
}

type Key = { id: string; key: Buffer };

function toKey(hex: string, label: string): Key {
  const trimmed = hex.trim();
  if (!HEX64.test(trimmed))
    throw new Error(`${label} must be a 64-character hex string (32 bytes).`);
  const key = Buffer.from(trimmed, 'hex');
  return { id: crypto.createHash('sha256').update(key).digest('hex').slice(0, 8), key };
}

export class Keyring {
  private readonly current: Key;
  private readonly previous: Key[];

  private constructor(current: Key, previous: Key[]) {
    this.current = current;
    this.previous = previous;
  }

  static fromHex(
    currentHex: string,
    previousHex: readonly string[] = [],
    label = 'The encryption key',
  ) {
    return new Keyring(
      toKey(currentHex, label),
      previousHex.map((h, i) => toKey(h, `RUNVEY_ENCRYPTION_KEY_PREV[${i}]`)),
    );
  }

  get keyId(): string {
    return this.current.id;
  }

  // Ids of every configured key, current first.
  get keyIds(): string[] {
    return [this.current.id, ...this.previous.map((k) => k.id)];
  }

  // Only the enc:v1: envelope is ciphertext; any other text is a value the user typed.
  static isCiphertext(value: string): boolean {
    return value.startsWith(V1);
  }

  isCurrent(value: string): boolean {
    return value.startsWith(`${V1}${this.current.id}:`);
  }

  encrypt(plaintext: string, aad: string): string {
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv(ALGORITHM, this.current.key, iv);
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const b64 = (b: Buffer) => b.toString('base64url');
    return `${V1}${this.current.id}:${b64(iv)}:${b64(cipher.getAuthTag())}:${b64(ct)}`;
  }

  // Decrypts a value from encrypt(). Anything that is not ciphertext is returned unchanged.
  decrypt(value: string, aad: string): string {
    if (!Keyring.isCiphertext(value)) return value;
    const [kid, iv, tag, ct] = value.slice(V1.length).split(':');
    if (!kid || !iv || !tag || ct === undefined) throw new DecryptError('is malformed');
    const key = [this.current, ...this.previous].find((k) => k.id === kid);
    if (!key) {
      throw new DecryptError(
        `was encrypted with key ${kid}, which is not configured (the current key is ${this.current.id})`,
      );
    }
    try {
      const decipher = crypto.createDecipheriv(ALGORITHM, key.key, Buffer.from(iv, 'base64url'));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      decipher.setAAD(Buffer.from(aad, 'utf8'));
      return Buffer.concat([
        decipher.update(Buffer.from(ct, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new DecryptError(
        'could not be decrypted (wrong key, or the value was moved or changed)',
      );
    }
  }
}

export type KeySource = 'key-file' | 'env' | 'data-dir-file' | 'generated';

export type KeyOptions = {
  keyFile?: string;
  key?: string;
  previous: readonly string[];
  dataDir: string;
};

export function resolveKeyring(opts: KeyOptions & { mayGenerate: boolean }): {
  keyring: Keyring;
  source: KeySource;
} {
  const generatedPath = path.join(opts.dataDir, GENERATED_KEY_FILE);
  let hex: string;
  let source: KeySource;
  if (opts.keyFile) {
    try {
      hex = fs.readFileSync(opts.keyFile, 'utf8');
    } catch (err) {
      throw new Error(
        `RUNVEY_ENCRYPTION_KEY_FILE (${opts.keyFile}) could not be read: ${(err as Error).message}`,
      );
    }
    source = 'key-file';
  } else if (opts.key) {
    hex = opts.key;
    source = 'env';
  } else if (fs.existsSync(generatedPath)) {
    hex = fs.readFileSync(generatedPath, 'utf8');
    source = 'data-dir-file';
  } else if (!opts.mayGenerate) {
    throw new Error(
      'Stored secrets exist but no encryption key is configured. Set RUNVEY_ENCRYPTION_KEY_FILE ' +
        '(or RUNVEY_ENCRYPTION_KEY) to the key they were encrypted with: a new key could not read them.',
    );
  } else {
    hex = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(opts.dataDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(generatedPath, `${hex}\n`, { mode: 0o600, flag: 'wx' });
    source = 'generated';
  }
  const label =
    source === 'env'
      ? 'RUNVEY_ENCRYPTION_KEY'
      : `The key in ${source === 'key-file' ? opts.keyFile : generatedPath}`;
  return { keyring: Keyring.fromHex(hex, opts.previous, label), source };
}

// Resolves the key at startup and checks it against the one the database recorded, so a wrong or
// missing key stops the server before any secret is read or written.
export async function initEncryption(
  handle: DbHandle,
  opts: KeyOptions,
): Promise<{ keyring: Keyring; source: KeySource }> {
  const meta = new InstanceMetaRepository(handle.db);
  const recorded = await meta.get(META_KEY_ID);
  const resolved = resolveKeyring({ ...opts, mayGenerate: recorded === undefined });
  if (recorded && !resolved.keyring.keyIds.includes(recorded)) {
    throw new Error(
      `Stored secrets were encrypted with key ${recorded}, but the configured key is ${resolved.keyring.keyId}. ` +
        'Configure the original key, or list it in RUNVEY_ENCRYPTION_KEY_PREV while rotating.',
    );
  }
  if (recorded !== resolved.keyring.keyId) await meta.set(META_KEY_ID, resolved.keyring.keyId);
  return resolved;
}
