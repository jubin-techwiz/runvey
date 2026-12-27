import { describe, expect, it } from 'vitest';
import { HttpError } from '../../src/errors.ts';
import {
  assertMayRedirectCredentials,
  isSecretVariable,
  MASK,
  maskHeaderMap,
  maskVariables,
  restoreHeaderMap,
  restoreVariables,
} from '../../src/security/secret-fields.ts';

describe('variables', () => {
  it('marked secrets and secret-looking names are masked; template references are not', () => {
    const masked = maskVariables([
      { name: 'orderId', value: 'ord_1', secret: false },
      { name: 'pin', value: '1234', secret: true },
      { name: 'apiToken', value: 'abc123', secret: false },
      { name: 'authHeader', value: 'Bearer {{apiToken}}', secret: false },
      { name: 'empty', value: '', secret: true },
    ]);
    expect(masked.map((v) => v.value)).toEqual(['ord_1', MASK, MASK, 'Bearer {{apiToken}}', '']);
    expect(isSecretVariable({ name: 'apiToken', value: 'x', secret: false })).toBe(true);
    expect(isSecretVariable({ name: 'author', value: 'x', secret: false })).toBe(false);
  });

  it('masked value round-trips: *** keeps the stored value', () => {
    const stored = [{ name: 'apiToken', value: 'real-secret', secret: true }];
    const out = restoreVariables([{ name: 'apiToken', value: MASK, secret: true }], stored);
    expect(out).toEqual(stored);
  });

  it('a new value replaces the stored one', () => {
    const out = restoreVariables(
      [{ name: 'apiToken', value: 'new', secret: true }],
      [{ name: 'apiToken', value: 'old', secret: true }],
    );
    expect(out[0]?.value).toBe('new');
  });

  it('*** with nothing stored is refused, never saved as the value', () => {
    expect(() => restoreVariables([{ name: 'apiToken', value: MASK, secret: true }], [])).toThrow(
      'Variable "apiToken" is hidden and has no saved value. Enter its value again.',
    );
  });
});

describe('headers', () => {
  it('hides every header value except known-benign ones', () => {
    expect(
      maskHeaderMap({
        Authorization: 'Bearer abc',
        'X-Pwd': 'hunter2',
        'X-Custom': 'value',
        Accept: 'application/json',
        'X-Tenant': 'eu',
        'X-Ref': '{{apiToken}}',
      }),
    ).toEqual({
      Authorization: MASK,
      'X-Pwd': MASK,
      'X-Custom': MASK,
      Accept: 'application/json',
      'X-Tenant': 'eu',
      'X-Ref': '{{apiToken}}',
    });
  });

  it('restores masked headers and refuses ones with no saved value', () => {
    expect(restoreHeaderMap({ Authorization: MASK }, { Authorization: 'Bearer real' })).toEqual({
      Authorization: 'Bearer real',
    });
    expect(() => restoreHeaderMap({ Authorization: MASK }, {})).toThrow(HttpError);
  });
});

describe('who may change where credentials go', () => {
  const stored = { baseUrl: 'https://api.example.com', trustedHosts: [] };

  it('editors may not point saved credentials at a new host', () => {
    expect(() =>
      assertMayRedirectCredentials(
        'editor',
        true,
        stored,
        { baseUrl: 'https://evil.example' },
        'environment',
      ),
    ).toThrow(/Only an admin of this workspace can change where it sends them/);
  });

  it('admins may, and anyone may when there are no saved credentials or nothing changes', () => {
    expect(() =>
      assertMayRedirectCredentials('admin', true, stored, { baseUrl: 'https://x' }, 'environment'),
    ).not.toThrow();
    expect(() =>
      assertMayRedirectCredentials(
        'editor',
        false,
        stored,
        { baseUrl: 'https://x' },
        'environment',
      ),
    ).not.toThrow();
    expect(() =>
      assertMayRedirectCredentials(
        'editor',
        true,
        stored,
        { baseUrl: 'https://api.example.com' },
        'environment',
      ),
    ).not.toThrow();
  });
});
