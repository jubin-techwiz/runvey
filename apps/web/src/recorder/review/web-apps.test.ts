import type { BrowserAction, BrowserExtract } from '@runvey/contracts';
import { describe, expect, it } from 'vitest';
import { STAGING } from '@/test/fixtures.ts';
import { suggestWebAppName, webAppNameProblem, withWebApp } from './review-state.ts';

describe('suggestWebAppName', () => {
  it('takes the first host label that is not a tier or www', () => {
    expect(suggestWebAppName('https://qa.shop.example.com/login')).toBe('shop');
    expect(suggestWebAppName('https://www.admin.example')).toBe('admin');
    expect(suggestWebAppName('https://my-shop.example')).toBe('myShop');
  });

  it('falls back when the host has no usable label', () => {
    expect(suggestWebAppName('http://localhost:5173/')).toBe('localhost');
    expect(suggestWebAppName('http://127.0.0.1:3000/')).toBe('app');
    expect(suggestWebAppName('not a url')).toBe('app');
  });
});

describe('withWebApp', () => {
  const app = { name: 'shop', url: 'https://qa.example/shop' };
  const actions: BrowserAction[] = [
    { type: 'navigate', url: 'https://qa.example/shop/cart' },
    { type: 'navigate', url: 'https://qa.example/shopping' },
    { type: 'waitForPopup', urlContains: 'https://qa.example/shop?step=2' },
    { type: 'click', selector: '#buy' },
  ];
  const extracts: BrowserExtract[] = [
    { variable: 'id', source: 'response', urlContains: 'https://qa.example/shop/api' },
    { variable: 'sid', source: 'cookie', cookieName: 'sid' },
  ];

  it('rewrites values under a web app with a path, never a longer path that only shares it', () => {
    const out = withWebApp({ actions, extracts }, app);
    expect(out.actions).toEqual([
      { type: 'navigate', url: '{{shop}}/cart' },
      { type: 'navigate', url: 'https://qa.example/shopping' },
      { type: 'waitForPopup', urlContains: '{{shop}}?step=2' },
      { type: 'click', selector: '#buy' },
    ]);
    expect(out.extracts[0]).toMatchObject({ urlContains: '{{shop}}/api' });
    expect(out.extracts[1]).toEqual(extracts[1]);
  });

  it('with no web app, nothing changes', () => {
    const browser = { actions, extracts };
    expect(withWebApp(browser, null)).toBe(browser);
  });
});

describe('webAppNameProblem', () => {
  const env = {
    ...STAGING,
    variables: [...STAGING.variables],
    apis: [],
    webApps: [{ name: 'shop', url: 'https://a.example' }],
  };

  it('refuses names a variable or another web app already has, in any case', () => {
    expect(webAppNameProblem('Region', env)).toBe(
      "A variable and a web app can't both be called Region.",
    );
    expect(webAppNameProblem('SHOP', env)).toBe('Staging already has a web app called SHOP.');
    expect(webAppNameProblem('admin', env)).toBeNull();
  });
});
