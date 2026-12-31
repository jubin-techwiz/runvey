import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { keyOptionsFrom, loadEnv, netPolicyFrom, smtpSettingsFrom } from '../src/config/env.ts';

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

describe('SMTP settings', () => {
  const base = { DATABASE_URL: 'pglite:memory' };

  it('is off without a host and a sender', () => {
    expect(smtpSettingsFrom(loadEnv(base))).toBeUndefined();
    expect(
      smtpSettingsFrom(loadEnv({ ...base, RUNVEY_SMTP_HOST: 'smtp.example.test' })),
    ).toBeUndefined();
  });

  it('defaults to port 587 with STARTTLS, and implicit TLS on 465', () => {
    const on = {
      ...base,
      RUNVEY_SMTP_HOST: 'smtp.example.test',
      RUNVEY_SMTP_FROM: 'runvey@example.test',
    };
    expect(smtpSettingsFrom(loadEnv(on))).toEqual({
      host: 'smtp.example.test',
      port: 587,
      secure: false,
      from: 'runvey@example.test',
    });
    expect(smtpSettingsFrom(loadEnv({ ...on, RUNVEY_SMTP_PORT: '465' }))?.secure).toBe(true);
    expect(
      smtpSettingsFrom(loadEnv({ ...on, RUNVEY_SMTP_PORT: '465', RUNVEY_SMTP_SECURE: 'false' }))
        ?.secure,
    ).toBe(false);
  });

  it('reads the password from a file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'runvey-smtp-'));
    const file = path.join(dir, 'pass');
    const pass = ['from', 'a', 'file'].join('-');
    writeFileSync(file, `${pass}\n`);
    const settings = smtpSettingsFrom(
      loadEnv({
        ...base,
        RUNVEY_SMTP_HOST: 'smtp.example.test',
        RUNVEY_SMTP_FROM: 'runvey@example.test',
        RUNVEY_SMTP_USER: 'alerts',
        RUNVEY_SMTP_PASSWORD_FILE: file,
      }),
    );
    expect(settings?.auth).toEqual({ user: 'alerts', pass });
  });
});
