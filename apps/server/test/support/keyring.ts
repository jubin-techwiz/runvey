import { Keyring } from '../../src/security/encryption.ts';

// A fixed key for tests. Never used outside them.
export const testKeyring = Keyring.fromHex('5a'.repeat(32), [], 'The test key');
