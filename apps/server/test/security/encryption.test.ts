import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../../src/db/client.ts';
import {
  DecryptError,
  initEncryption,
  Keyring,
  resolveKeyring,
} from '../../src/security/encryption.ts';
import { createTestDb } from '../support/db.ts';

const hex = () => randomBytes(32).toString('hex');
const dir = () => mkdtempSync(join(tmpdir(), 'runvey-key-'));

describe('keyring', () => {
  it('encrypt then decrypt round-trips, with a version and key-id prefix', () => {
    const ring = Keyring.fromHex(hex());
    const blob = ring.encrypt('s3cret!', 'environment:e1:variables:token');
    expect(blob).toMatch(new RegExp(`^enc:v1:${ring.keyId}:[\\w-]+:[\\w-]+:[\\w-]+$`));
    expect(blob).not.toContain('s3cret');
    expect(ring.decrypt(blob, 'environment:e1:variables:token')).toBe('s3cret!');
  });

  it('a wrong AAD throws DecryptError', () => {
    const ring = Keyring.fromHex(hex());
    const blob = ring.encrypt('x', 'environment:e1:variables:token');
    expect(() => ring.decrypt(blob, 'environment:e2:variables:token')).toThrow(DecryptError);
  });

  it('decrypts with a previous key after rotation', () => {
    const oldHex = hex();
    const blob = Keyring.fromHex(oldHex).encrypt('kept', 'a');
    const rotated = Keyring.fromHex(hex(), [oldHex]);
    expect(rotated.decrypt(blob, 'a')).toBe('kept');
    expect(rotated.isCurrent(blob)).toBe(false);
    expect(rotated.isCurrent(rotated.encrypt('new', 'a'))).toBe(true);
  });

  it('an unknown key id says which key it needs', () => {
    const blob = Keyring.fromHex(hex()).encrypt('x', 'a');
    expect(() => Keyring.fromHex(hex()).decrypt(blob, 'a')).toThrow(
      /encrypted with key [0-9a-f]{8}, which is not configured/,
    );
  });

  it('only enc:v1: is ciphertext; other text is returned as it is', () => {
    const ring = Keyring.fromHex(hex());
    expect(Keyring.isCiphertext('enc:something')).toBe(false);
    expect(ring.decrypt('plain text', 'a')).toBe('plain text');
  });

  it('rejects a key that is not 64 hex characters', () => {
    expect(() => Keyring.fromHex('abc')).toThrow(/64-character hex/);
  });
});

describe('key sources', () => {
  it('prefers the key file, then the variable', () => {
    const d = dir();
    const fileHex = hex();
    writeFileSync(join(d, 'k'), `${fileHex}\n`);
    const fromFile = resolveKeyring({
      keyFile: join(d, 'k'),
      key: hex(),
      previous: [],
      dataDir: d,
      mayGenerate: false,
    });
    expect(fromFile.source).toBe('key-file');
    expect(fromFile.keyring.keyId).toBe(Keyring.fromHex(fileHex).keyId);
    expect(
      resolveKeyring({ key: hex(), previous: [], dataDir: d, mayGenerate: false }).source,
    ).toBe('env');
  });

  it('generates a key file once, readable only by its owner', () => {
    const d = dir();
    const first = resolveKeyring({ previous: [], dataDir: d, mayGenerate: true });
    expect(first.source).toBe('generated');
    expect(statSync(join(d, '.encryption-key')).mode & 0o777).toBe(0o600);
    const again = resolveKeyring({ previous: [], dataDir: d, mayGenerate: true });
    expect(again.source).toBe('data-dir-file');
    expect(again.keyring.keyId).toBe(first.keyring.keyId);
    expect(readFileSync(join(d, '.encryption-key'), 'utf8').trim()).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses to generate a key when secrets already exist', () => {
    expect(() => resolveKeyring({ previous: [], dataDir: dir(), mayGenerate: false })).toThrow(
      /Stored secrets exist but no encryption key is configured/,
    );
  });
});

describe('initEncryption', () => {
  let handle: DbHandle | undefined;
  afterEach(async () => {
    await handle?.close();
    handle = undefined;
  });

  it('records the key on first start and accepts it again', async () => {
    handle = await createTestDb();
    const d = dir();
    const first = await initEncryption(handle, { previous: [], dataDir: d });
    expect(first.source).toBe('generated');
    const second = await initEncryption(handle, { previous: [], dataDir: d });
    expect(second.keyring.keyId).toBe(first.keyring.keyId);
  });

  it('with no key and recorded secrets, startup refuses', async () => {
    handle = await createTestDb();
    await initEncryption(handle, { key: hex(), previous: [], dataDir: dir() });
    const empty = dir();
    await expect(initEncryption(handle, { previous: [], dataDir: empty })).rejects.toThrow(
      /no encryption key is configured/,
    );
    expect(existsSync(join(empty, '.encryption-key'))).toBe(false);
  });

  it('a different key is refused unless the recorded one is a previous key', async () => {
    handle = await createTestDb();
    const oldHex = hex();
    await initEncryption(handle, { key: oldHex, previous: [], dataDir: dir() });
    await expect(
      initEncryption(handle, { key: hex(), previous: [], dataDir: dir() }),
    ).rejects.toThrow(/were encrypted with key [0-9a-f]{8}/);
    const rotated = await initEncryption(handle, {
      key: hex(),
      previous: [oldHex],
      dataDir: dir(),
    });
    expect(rotated.source).toBe('env');
  });
});
