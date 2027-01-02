import { DecryptError, Keyring } from '../security/encryption.ts';
import type { Variable } from '../security/secret-fields.ts';

// At-rest encryption for credential-bearing records, used by repositories only. Every value in a
// credential map is encrypted, not just values whose name looks secret, so a secret under an
// innocent name is protected too. (What the API shows is decided separately, in secret-fields.)
//
// Each value is bound (AAD) to "<record>:<field>:<name>", so copying it to another record or field
// makes it unreadable. A value that can't be decrypted is kept as ciphertext, untouched: writing it
// back keeps it, restoring the right key recovers it, and it is never used as a credential.

type StrMap = Record<string, string>;

export class SecretCodec {
  // Values that could not be decrypted since this codec was created (reported at startup/health).
  failures = 0;

  private readonly keyring: Keyring;
  private readonly onFailure: ((where: string, err: DecryptError) => void) | undefined;

  constructor(keyring: Keyring, onFailure?: (where: string, err: DecryptError) => void) {
    this.keyring = keyring;
    this.onFailure = onFailure;
  }

  private encodeValue(value: string, aad: string): string {
    return value !== '' && !Keyring.isCiphertext(value) ? this.keyring.encrypt(value, aad) : value;
  }

  private decodeValue(value: string, aad: string): string {
    if (!Keyring.isCiphertext(value)) return value;
    try {
      return this.keyring.decrypt(value, aad);
    } catch (err) {
      if (!(err instanceof DecryptError)) throw err;
      this.failures++;
      this.onFailure?.(aad, err);
      return value;
    }
  }

  encodeString(value: string, aad: string): string {
    return this.encodeValue(value, aad);
  }

  decodeString(value: string, aad: string): string {
    return this.decodeValue(value, aad);
  }

  encodeMap(m: StrMap, aad: string): StrMap {
    return Object.fromEntries(
      Object.entries(m).map(([k, v]) => [k, this.encodeValue(v, `${aad}:${k}`)]),
    );
  }

  decodeMap(m: StrMap, aad: string): StrMap {
    return Object.fromEntries(
      Object.entries(m).map(([k, v]) => [k, this.decodeValue(v, `${aad}:${k}`)]),
    );
  }

  encodeVariables(list: readonly Variable[], aad: string): Variable[] {
    return list.map((v) => ({ ...v, value: this.encodeValue(v.value, `${aad}:${v.name}`) }));
  }

  decodeVariables(list: readonly Variable[], aad: string): Variable[] {
    return list.map((v) => ({ ...v, value: this.decodeValue(v.value, `${aad}:${v.name}`) }));
  }
}
