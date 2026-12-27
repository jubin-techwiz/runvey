import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePostman } from '../../src/imports/postman-import.ts';

const collection = JSON.parse(
  readFileSync(new URL('../fixtures/specs/collection-v21.json', import.meta.url), 'utf8'),
);

describe('Postman import', () => {
  it('imports a Postman 2.1 collection with folders as tags', () => {
    const r = parsePostman(collection);
    expect(r).toMatchObject({
      name: 'Orders (Postman)',
      specVersion: 'Postman 2.1',
      type: 'postman',
    });
    expect(r.definitions.map((d) => [d.tag, d.method, d.path, d.summary])).toEqual([
      ['Orders', 'GET', '/orders', 'List orders'],
      ['Orders', 'GET', '/orders/{orderId}', 'Get order'],
      ['Orders / Refunds', 'POST', '/orders/{orderId}/refunds', 'Create refund'],
      ['default', 'GET', '/ping', 'Ping'],
    ]);
    const list = r.definitions[0];
    expect(list?.parameters.map((p) => [p.in, p.name, p.example])).toEqual([
      ['query', 'page', '1'],
      ['query', 'size', '{{pageSize}}'],
    ]);
    expect(r.definitions[1]?.parameters).toEqual([
      {
        name: 'orderId',
        in: 'path',
        required: true,
        description: null,
        schema: null,
        example: null,
      },
    ]);
  });

  it('turns collection variables into source variables and auth into a header', () => {
    const r = parsePostman(collection);
    expect(r.sourceVariables).toEqual([
      { name: 'baseUrl', value: 'https://orders.example.test', secret: false },
      { name: 'accessToken', value: 'collection-token-value-0001', secret: true },
      { name: 'pageSize', value: '20', secret: false },
    ]);
    expect(r.sourceDefaultHeaders).toEqual({ Authorization: 'Bearer {{accessToken}}' });
    expect(r.detectedBaseUrl).toBe('https://orders.example.test');
  });

  it('drops credentials pasted into examples', () => {
    const refund = parsePostman(collection).definitions[2];
    const header = refund?.parameters.find((p) => p.name === 'X-Api-Key');
    expect(header).toMatchObject({ in: 'header', example: null });
    expect(refund?.requestBody).toMatchObject({ contentType: 'application/json' });
    expect(refund?.requestBody?.example).toEqual({ orderId: 'o-1', amount: 10, password: '' });
    expect(JSON.stringify(refund)).not.toMatch(/pasted-real-key|hunter2/);
  });

  it('refuses Postman v1 collections with a hint', () => {
    expect(() => parsePostman({ id: 'x', name: 'Old', requests: [] })).toThrow(
      /Export it as Collection v2.1/,
    );
  });
});
