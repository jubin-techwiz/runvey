import { describe, expect, it } from 'vitest';
import {
  credentialHostsFor,
  guardDefaultCredentials,
  isHostAllowed,
  parsePattern,
} from '../../src/security/credential-hosts.ts';

describe('host patterns', () => {
  it('parses host, host:port, full URLs and wildcards', () => {
    expect(parsePattern('api.example.com')).toEqual({
      hostname: 'api.example.com',
      port: null,
      wildcard: false,
    });
    expect(parsePattern('api.example.com:8443')).toEqual({
      hostname: 'api.example.com',
      port: '8443',
      wildcard: false,
    });
    expect(parsePattern('https://api.example.com/v1')).toEqual({
      hostname: 'api.example.com',
      port: '443',
      wildcard: false,
    });
    expect(parsePattern('*.example.com')).toEqual({
      hostname: 'example.com',
      port: null,
      wildcard: true,
    });
    expect(parsePattern('  ')).toBeNull();
  });

  it('matches names, ports and subdomains', () => {
    expect(isHostAllowed('https://api.example.com/x', ['api.example.com'])).toBe(true);
    expect(isHostAllowed('https://api.example.com/x', ['https://api.example.com'])).toBe(true);
    expect(isHostAllowed('http://api.example.com:8080/x', ['https://api.example.com'])).toBe(false);
    expect(isHostAllowed('https://a.b.example.com', ['*.example.com'])).toBe(true);
    expect(isHostAllowed('https://example.com', ['*.example.com'])).toBe(false);
    expect(isHostAllowed('https://evil-example.com', ['*.example.com'])).toBe(false);
    expect(isHostAllowed('not a url', ['example.com'])).toBe(false);
  });
});

describe('credential hosts', () => {
  it('nothing to protect without an environment or source', () => {
    expect(credentialHostsFor({ vars: {} })).toBeUndefined();
  });

  it('an environment with no host trusts nothing', () => {
    expect(credentialHostsFor({ environment: {}, vars: {} })).toEqual([]);
  });

  it('collects base URLs and trusted hosts, resolving environment variables', () => {
    const hosts = credentialHostsFor({
      environment: {
        baseUrl: 'https://{{tenant}}.api.example.com',
        trustedHosts: ['auth.example.com'],
      },
      source: { serviceBaseUrl: 'https://orders.example.com', serviceBaseUrlConfirmed: true },
      vars: { tenant: 'eu' },
    });
    expect(hosts).toEqual([
      'https://eu.api.example.com',
      'https://orders.example.com',
      'auth.example.com',
    ]);
  });

  it("an environment's hosts include each API's URL and each web app", () => {
    const hosts = credentialHostsFor({
      environment: {
        baseUrl: 'https://api.qa.example.com',
        serviceUrls: ['https://pets.qa.example.com', '', 'https://shop.qa.example.com/app'],
        trustedHosts: [],
      },
      vars: {},
    });
    expect(hosts).toEqual([
      'https://api.qa.example.com',
      'https://pets.qa.example.com',
      'https://shop.qa.example.com/app',
    ]);
  });

  it("an API's settings are their own record: only their URL", () => {
    expect(
      credentialHostsFor({ apiRow: { baseUrl: 'https://{{h}}.example.com' }, vars: { h: 'pets' } }),
    ).toEqual(['https://pets.example.com']);
    expect(credentialHostsFor({ apiRow: { baseUrl: '' }, vars: {} })).toEqual([]);
  });

  it('an unconfirmed base URL from an imported spec is not trusted', () => {
    expect(
      credentialHostsFor({
        source: { serviceBaseUrl: 'https://evil.example', serviceBaseUrlConfirmed: false },
        vars: {},
      }),
    ).toEqual([]);
  });
});

describe('guardDefaultCredentials', () => {
  const defaults = { Authorization: 'Bearer abc', Accept: 'application/json' };

  it('keeps defaults for a trusted host', () => {
    expect(
      guardDefaultCredentials('https://api.example.com/x', defaults, ['api.example.com']).defaults,
    ).toBe(defaults);
  });

  it('drops credential headers for another host and says so', () => {
    const out = guardDefaultCredentials('https://evil.example/x', defaults, ['api.example.com']);
    expect(out.defaults).toEqual({ Accept: 'application/json' });
    expect(out.withheldFor).toBe('evil.example');
    expect(out.warnings[0]).toMatch(
      /evil\.example is not one of this environment's configured hosts.*Authorization/,
    );
  });
});
