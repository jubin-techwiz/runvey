import { describe, expect, it } from 'vitest';
import { UpdateEnvironmentRequest } from './environments.ts';
import { matchWebApp, toWebAppValue } from './web-apps.ts';

describe('web apps', () => {
  const site = { name: 'site', url: 'https://qa.example' };
  const shop = { name: 'shop', url: 'https://qa.example/shop' };

  it('the longest matching web app wins', () => {
    expect(matchWebApp('https://qa.example/shop/cart', [site, shop])).toEqual({
      name: 'shop',
      rest: '/cart',
    });
    expect(matchWebApp('https://qa.example/about', [site, shop])).toEqual({
      name: 'site',
      rest: '/about',
    });
  });

  it('matches only at a path boundary', () => {
    expect(matchWebApp('https://qa.example/shopping', [shop])).toBeNull();
    expect(matchWebApp('https://qa.example/shop', [shop])).toEqual({ name: 'shop', rest: '' });
    expect(matchWebApp('https://qa.example/shop?x=1', [shop])).toEqual({
      name: 'shop',
      rest: '?x=1',
    });
    expect(matchWebApp('https://qa.example.evil/shop', [shop])).toBeNull();
  });

  it('writes a matching value with the web app name', () => {
    const qa = [{ name: 'shop', url: 'https://qa.shop.example' }];
    expect(toWebAppValue('https://qa.shop.example/checkout?x=1', qa)).toBe('{{shop}}/checkout?x=1');
    expect(toWebAppValue('https://pay.example.net/checkout', qa)).toBe(
      'https://pay.example.net/checkout',
    );
  });

  it('an environment refuses two web apps with one name, and a URL with a query', () => {
    const twice = UpdateEnvironmentRequest.safeParse({
      webApps: [
        { name: 'Shop', url: 'https://a.example' },
        { name: 'shop', url: 'https://b.example' },
      ],
    });
    expect(twice.success).toBe(false);
    const query = UpdateEnvironmentRequest.safeParse({
      webApps: [{ name: 'shop', url: 'https://a.example/?tab=1' }],
    });
    expect(query.success).toBe(false);
    const ok = UpdateEnvironmentRequest.safeParse({
      webApps: [{ name: 'shop', url: 'https://a.example/shop/' }],
    });
    expect(ok.success && ok.data.webApps).toEqual([
      { name: 'shop', url: 'https://a.example/shop' },
    ]);
  });
});
