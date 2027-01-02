import { describe, expect, it } from 'vitest';
import { bytesToText, decode, encode, parseDataUri, textToBytes, toDataUri } from './codec.ts';

const STD = { alphabet: 'standard', padding: true, wrap: 0 } as const;
const VECTORS: [string, string][] = [
  ['', ''],
  ['f', 'Zg=='],
  ['fo', 'Zm8='],
  ['foo', 'Zm9v'],
  ['foob', 'Zm9vYg=='],
  ['fooba', 'Zm9vYmE='],
  ['foobar', 'Zm9vYmFy'],
];
const ok = (r: ReturnType<typeof decode>) => {
  if (!r.ok) throw new Error(r.message);
  return r;
};

describe('Base64 codec', () => {
  it.each(VECTORS)('RFC 4648 §10: %j ⇄ %j', (text, b64) => {
    expect(encode(textToBytes(text), STD)).toBe(b64);
    expect(bytesToText(ok(decode(b64)).bytes)).toBe(text);
  });

  it('both alphabets', () => {
    const bytes = Uint8Array.of(0xfb, 0xff, 0xbf);
    expect(encode(bytes, STD)).toBe('+/+/');
    expect(encode(bytes, { ...STD, alphabet: 'url' })).toBe('-_-_');
    expect(ok(decode('+/+/'))).toMatchObject({ alphabet: 'standard' });
    const url = ok(decode('-_-_'));
    expect(url.alphabet).toBe('url');
    expect([...url.bytes]).toEqual([0xfb, 0xff, 0xbf]);
  });

  it('padding off', () => {
    expect(encode(textToBytes('f'), { ...STD, padding: false })).toBe('Zg');
    expect(encode(textToBytes('fo'), { ...STD, padding: false })).toBe('Zm8');
    expect(bytesToText(ok(decode('Zg')).bytes)).toBe('f');
  });

  it('wrap 76', () => {
    const out = encode(new Uint8Array(100).fill(65), { ...STD, wrap: 76 });
    const lines = out.split('\n');
    expect(lines[0]).toHaveLength(76);
    expect(lines.every((l) => l.length <= 76)).toBe(true);
    expect(ok(decode(out)).bytes).toHaveLength(100);
  });

  it('invalid character names its position', () => {
    expect(decode('Zm9v!mFy')).toEqual({
      ok: false,
      message: 'Invalid character "!" at position 5.',
      index: 4,
    });
  });

  it('length ≡ 1 mod 4 is refused', () => {
    expect(decode('Zm9vY')).toEqual({
      ok: false,
      message:
        'This is 5 characters long, one more than whole Base64 allows. A character may be missing or extra.',
      index: 4,
    });
  });

  it('a mixed alphabet is refused', () => {
    expect(decode('ab+c_d==')).toEqual({
      ok: false,
      message: 'This mixes the standard alphabet (+ /) with the URL-safe one (- _) at position 5.',
      index: 4,
    });
  });

  it('a non-UTF-8 result is binary', () => {
    expect(bytesToText(Uint8Array.of(0xff, 0xfe, 0x00))).toBeNull();
    expect(bytesToText(textToBytes('café ✓'))).toBe('café ✓');
  });

  it('data URIs round-trip', () => {
    const bytes = Uint8Array.of(137, 80, 78, 71);
    const uri = toDataUri('image/png', bytes);
    expect(uri).toBe('data:image/png;base64,iVBORw==');
    expect(parseDataUri(uri)).toEqual({ mime: 'image/png', payload: 'iVBORw==' });
    expect(parseDataUri('  data:;base64,Zg==')).toEqual({
      mime: 'application/octet-stream',
      payload: 'Zg==',
    });
    expect(parseDataUri('Zg==')).toBeNull();
  });

  it('a 5 MB input encodes without a stack overflow', () => {
    const big = new Uint8Array(5 * 1024 * 1024).fill(7);
    const out = encode(big, STD);
    expect(out).toHaveLength(Math.ceil(big.length / 3) * 4);
    expect(ok(decode(out)).bytes).toHaveLength(big.length);
  });
});
