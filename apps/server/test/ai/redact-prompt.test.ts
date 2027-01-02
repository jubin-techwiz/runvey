import { describe, expect, it } from 'vitest';
import { redactPrompt } from '../../src/ai/redact-prompt.ts';
import { KnownSecrets } from '../../src/security/known-secrets.ts';

const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJ1MSJ9', 'c2lnbmF0dXJlLXZhbHVl'].join('.');

describe('redactPrompt', () => {
  it('a known secret value is redacted anywhere in the text', () => {
    const known = new KnownSecrets();
    known.registerDeclared(['letmein-42']);
    const out = redactPrompt('password=letmein-42 and "x":"letmein-42"', known);
    expect(out).toBe('password=[REDACTED] and "x":"[REDACTED]"');
  });

  it('a JWT in a body field is redacted', () => {
    const body = JSON.stringify({ data: { session: { value: jwt } }, ok: true });
    const out = redactPrompt(`Response body: ${body}`, new KnownSecrets());
    expect(out).not.toContain(jwt);
    expect(out).toContain('"value":"[REDACTED]"');
    expect(out).toContain('"ok":true');
  });

  it('a PEM private key block is redacted', () => {
    // Built at run time so secret scanners don't flag the fixture.
    const marker = (edge: string) => `-----${edge} RSA ${['PRIVATE', 'KEY'].join(' ')}-----`;
    const pem = [
      marker('BEGIN'),
      ['MIIEowIBAAKCAQEA', 'u1SU1LfVLPHCozMxH2Mo'].join(''),
      marker('END'),
    ].join('\n');
    const out = redactPrompt(`key:\n${pem}\nafter`, new KnownSecrets());
    expect(out).toBe('key:\n[REDACTED]\nafter');
  });

  it('redacts bearer tokens and well-known key shapes', () => {
    const aws = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
    const gh = ['ghp', 'a'.repeat(36)].join('_');
    const sk = [['sk', 'live'].join('-'), 'Zx9'.repeat(8)].join('_');
    const out = redactPrompt(
      `Authorization: Bearer abc.def-123\n${aws} ${gh} ${sk}`,
      new KnownSecrets(),
    );
    expect(out).toBe('Authorization: Bearer [REDACTED]\n[REDACTED] [REDACTED] [REDACTED]');
  });

  it('ordinary words and {{token}} references are untouched', () => {
    const text =
      'Send {{token}} as the Bearer header; the skeleton step-1 passed. eyJ alone is fine.';
    expect(redactPrompt(text, new KnownSecrets())).toBe(text);
  });
});
