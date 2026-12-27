import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SecretCodec } from '../src/repositories/secret-codec.ts';
import { Keyring } from '../src/security/encryption.ts';

const ring = () => Keyring.fromHex(randomBytes(32).toString('hex'));

describe('secret codec', () => {
  it('encrypts every variable and header value, bound to its record and field', () => {
    const codec = new SecretCodec(ring());
    const vars = codec.encodeVariables(
      [
        { name: 'orderId', value: 'ord_1', secret: false },
        { name: 'apiToken', value: 'real', secret: true },
      ],
      'environment:e1:variables',
    );
    expect(vars.every((v) => Keyring.isCiphertext(v.value))).toBe(true);
    const headers = codec.encodeMap(
      { Authorization: 'Bearer x', Empty: '' },
      'environment:e1:headers',
    );
    expect(Keyring.isCiphertext(headers.Authorization ?? '')).toBe(true);
    expect(headers.Empty).toBe('');
    expect(codec.decodeVariables(vars, 'environment:e1:variables').map((v) => v.value)).toEqual([
      'ord_1',
      'real',
    ]);
    expect(codec.decodeMap(headers, 'environment:e1:headers')).toEqual({
      Authorization: 'Bearer x',
      Empty: '',
    });
  });

  it('a value moved to another record does not decrypt, and is kept and counted', () => {
    const codec = new SecretCodec(ring());
    const headers = codec.encodeMap({ Authorization: 'Bearer x' }, 'environment:e1:headers');
    const moved = codec.decodeMap(headers, 'environment:e2:headers');
    expect(moved.Authorization).toBe(headers.Authorization);
    expect(codec.failures).toBe(1);
  });

  it('does not encrypt twice', () => {
    const codec = new SecretCodec(ring());
    const once = codec.encodeMap({ A: 'x' }, 'r:f');
    expect(codec.encodeMap(once, 'r:f')).toEqual(once);
  });
});
