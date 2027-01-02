import { describe, expect, it } from 'vitest';
import { KnownSecrets } from '../../src/security/known-secrets.ts';
import { REDACTED } from '../../src/security/redact.ts';

describe('known secrets', () => {
  it('masks registered values wherever they appear, including JSON-escaped forms', () => {
    const secrets = new KnownSecrets();
    secrets.register(['Fixture-Value-91', 'pa"ss-Word9']);
    expect(secrets.mask({ echo: 'reflected Fixture-Value-91', nested: ['pa"ss-Word9'] })).toEqual({
      echo: `reflected ${REDACTED}`,
      nested: [REDACTED],
    });
  });

  it('does not register short or ordinary values', () => {
    const secrets = new KnownSecrets();
    secrets.register(['abc', 'keep-alive', 'application/json', '{{apiToken}}', 42]);
    expect(secrets.mask({ a: 'keep-alive', b: 'application/json' })).toEqual({
      a: 'keep-alive',
      b: 'application/json',
    });
  });

  it('masks a value declared secret even when it is short or a plain word', () => {
    const secrets = new KnownSecrets();
    secrets.registerDeclared(['letmein', 'pin1', 'abc', '{{apiToken}}']);
    expect(secrets.mask({ url: '/ok?api_key=letmein&pin=pin1', other: 'abc' })).toEqual({
      url: `/ok?api_key=${REDACTED}&pin=${REDACTED}`,
      // Under 4 characters masking would mangle ordinary text; name-based masking covers it.
      other: 'abc',
    });
  });

  it('returns the same object when nothing matches', () => {
    const value = { a: 1 };
    expect(new KnownSecrets().mask(value)).toBe(value);
  });
});

describe('KnownSecrets limits', () => {
  const declared = (i: number) => `Declared-${i}-value`;
  const sniffed = (i: number) => `Sn1ffed${i}Value`;

  it('a capped set drops sniffed values before declared ones', () => {
    const known = new KnownSecrets();
    known.registerDeclared([declared(0)]);
    known.register(Array.from({ length: 250 }, (_, i) => sniffed(i)));
    expect(known.mask(`a ${declared(0)} b`)).toBe(`a ${REDACTED} b`);
  });

  it('an uncapped set keeps every value', () => {
    const known = new KnownSecrets({ maxValues: null });
    known.registerDeclared(Array.from({ length: 300 }, (_, i) => declared(i)));
    expect(known.mask(`${declared(0)} ${declared(299)}`)).toBe(`${REDACTED} ${REDACTED}`);
  });
});
