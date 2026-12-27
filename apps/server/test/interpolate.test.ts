import { describe, expect, it } from 'vitest';
import {
  applySecretMarkers,
  protectSecretVariables,
} from '../src/security/secret-interpolation.ts';
import { findUnresolved, interpolate, interpolateString } from '../src/util/interpolate.ts';

describe('interpolation', () => {
  it('replaces {{name}}, dotted paths and objects', () => {
    expect(interpolateString('{{base}}/orders/{{ id }}', { base: 'https://x', id: 7 })).toBe(
      'https://x/orders/7',
    );
    expect(interpolateString('{{user.name}}', { user: { name: 'Ann' } })).toBe('Ann');
    expect(interpolateString('{{obj}}', { obj: { a: 1 } })).toBe('{"a":1}');
    expect(interpolate({ h: ['{{a}}'] }, { a: 'b' })).toEqual({ h: ['b'] });
  });

  it('{{$uuid}} is a new value at every use', () => {
    const [a, b] = interpolateString('{{$uuid}} {{$uuid}}', {}).split(' ');
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(a).not.toBe(b);
  });

  it('reports unresolved names', () => {
    expect(findUnresolved({ url: '{{base}}/{{id}}', h: ['{{token}}'] }, { base: 'x' })).toEqual([
      'id',
      'token',
    ]);
    expect(interpolateString('Basic {{key}}', {})).toBe('Basic ');
  });
});

describe('secret markers', () => {
  const ctx = { apiToken: 'real-token-123', orderId: 'ord_1' };
  const isSecret = (name: string) => name === 'apiToken';

  it('secret values become markers until the target host is known', () => {
    const { ctx: protectedCtx, markers } = protectSecretVariables(ctx, isSecret);
    expect(protectedCtx.orderId).toBe('ord_1');
    expect(protectedCtx.apiToken).not.toBe('real-token-123');
    expect(markers.size).toBe(1);
  });

  it('secret markers survive interpolation and are restored for a trusted host', () => {
    const { ctx: p, markers } = protectSecretVariables(ctx, isSecret);
    const request = interpolate(
      {
        url: 'https://api.example.com/orders/{{orderId}}',
        headers: { Authorization: 'Bearer {{apiToken}}' },
      },
      p,
    );
    const out = applySecretMarkers(request, markers, { credentialHosts: ['api.example.com'] });
    expect(out.request.headers.Authorization).toBe('Bearer real-token-123');
    expect(out.withheld).toEqual([]);
  });

  it('secret variables are not sent to an untrusted host', () => {
    const { ctx: p, markers } = protectSecretVariables(ctx, isSecret);
    const request = interpolate(
      { url: 'https://evil.example/x', headers: { Authorization: 'Bearer {{apiToken}}' } },
      p,
    );
    const out = applySecretMarkers(request, markers, { credentialHosts: ['api.example.com'] });
    expect(out.request.headers.Authorization).toBe('Bearer ');
    expect(out.withheld).toEqual(['apiToken']);
    expect(out.warnings[0]).toMatch(
      /evil\.example is not one of this environment's configured hosts.*\{\{apiToken\}\}/,
    );
  });

  it("each secret goes only to its own record's hosts", () => {
    const { ctx: p, markers } = protectSecretVariables(
      { envToken: 'env-secret-1', apiKey: 'source-secret-2' },
      () => true,
    );
    const request = interpolate(
      { url: 'https://staging.example.com/x', headers: { A: '{{envToken}}', B: '{{apiKey}}' } },
      p,
    );
    const out = applySecretMarkers(request, markers, {
      credentialHosts: (name) =>
        name === 'envToken' ? ['staging.example.com'] : ['orders.example.com'],
    });
    expect(out.request.headers).toEqual({ A: 'env-secret-1', B: '' });
    expect(out.withheld).toEqual(['apiKey']);
    expect(out.sent).toEqual(['env-secret-1']);
  });

  it('a secret inside the host part is never trusted', () => {
    const { ctx: p, markers } = protectSecretVariables(ctx, isSecret);
    const request = interpolate({ url: 'https://{{apiToken}}.example.com/', headers: {} }, p);
    const out = applySecretMarkers(request, markers, { credentialHosts: ['*.example.com'] });
    expect(out.withheld).toEqual(['apiToken']);
  });
});

describe('keys from user input', () => {
  it('a key named __proto__ stays an ordinary key', () => {
    const input = JSON.parse('{"__proto__": "x-{{v}}", "a": "{{v}}"}') as Record<string, string>;
    const out = interpolate(input, { v: '1' }) as Record<string, unknown>;
    expect(Object.keys(out)).toEqual(['__proto__', 'a']);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(out, '__proto__')?.value).toBe('x-1');
  });
});
