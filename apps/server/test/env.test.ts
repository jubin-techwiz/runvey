import { describe, expect, it } from 'vitest';
import { keyOptionsFrom, loadEnv, netPolicyFrom } from '../src/config/env.ts';

const base = { DATABASE_URL: 'pglite:memory' };

describe('network settings', () => {
  it('private networks are allowed by default with a 25 MB response cap', () => {
    expect(netPolicyFrom(loadEnv(base))).toEqual({
      blockPrivateNetworks: false,
      allowedPrivateHosts: [],
      maxResponseBytes: 25 * 1024 * 1024,
    });
  });

  it('reads the block switch, the allowlist and the cap', () => {
    const env = loadEnv({
      ...base,
      RUNVEY_BLOCK_PRIVATE_NETWORKS: 'true',
      RUNVEY_ALLOWED_PRIVATE_HOSTS: ' build.internal, *.corp.example ,,',
      RUNVEY_MAX_RESPONSE_MB: '5',
    });
    expect(netPolicyFrom(env)).toEqual({
      blockPrivateNetworks: true,
      allowedPrivateHosts: ['build.internal', '*.corp.example'],
      maxResponseBytes: 5 * 1024 * 1024,
    });
  });

  it('rejects a bad switch value', () => {
    expect(() => loadEnv({ ...base, RUNVEY_BLOCK_PRIVATE_NETWORKS: 'yes' })).toThrow(
      /RUNVEY_BLOCK_PRIVATE_NETWORKS/,
    );
  });
});

describe('encryption settings', () => {
  it('passes the key file, key and previous keys through', () => {
    const env = loadEnv({
      ...base,
      RUNVEY_ENCRYPTION_KEY_FILE: '/run/secrets/runvey-key',
      RUNVEY_ENCRYPTION_KEY_PREV: 'aa, bb',
      RUNVEY_DATA_DIR: '/data',
    });
    expect(keyOptionsFrom(env)).toEqual({
      keyFile: '/run/secrets/runvey-key',
      previous: ['aa', 'bb'],
      dataDir: '/data',
    });
  });
});
