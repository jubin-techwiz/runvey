import type { Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BrowserPool } from '../../src/browser/browser-pool.ts';
import { selectorEngineScript } from '../../src/recorder/selector-engine.ts';
import { createNetGuard } from '../../src/security/net-guard.ts';

// The recorder's selector engine runs inside the page. Each test loads a fixture into real
// Chromium and asks the engine for an element's ranked candidates, then checks that each
// candidate finds that element again (the way a replay would, with Playwright's engines).

// What the page code below uses (the server's TypeScript has no DOM types).
type InPage = {
  document: { querySelector(q: string): unknown };
  __runveySelectors(el: unknown): string[];
};

let pool: BrowserPool;
let page: Page;
beforeAll(async () => {
  pool = new BrowserPool({
    guard: createNetGuard({
      blockPrivateNetworks: true,
      allowedPrivateHosts: [],
      maxResponseBytes: 1024,
    }),
    sandbox: 'auto',
    logger: { info() {}, warn() {}, error() {} },
  });
  const context = await (await pool.browser()).newContext({
    viewport: { width: 1280, height: 800 },
  });
  await context.addInitScript(selectorEngineScript());
  page = await context.newPage();
});
afterAll(async () => {
  await pool?.close();
});

const candidates = async (html: string, target: string): Promise<string[]> => {
  await page.setContent(`<!doctype html><html><body><main>${html}</main></body></html>`);
  return page.evaluate((q) => {
    const g = globalThis as unknown as InPage;
    return g.__runveySelectors(g.document.querySelector(q));
  }, target);
};

// Every candidate resolves, as its first match, to the element the engine was given.
const expectAllFind = async (list: string[], target: string) => {
  for (const sel of list) {
    const same = await page
      .locator(sel)
      .first()
      .evaluate(
        (el, q) => el === (globalThis as unknown as InPage).document.querySelector(q),
        target,
        {
          timeout: 2000,
        },
      );
    expect(same, sel).toBe(true);
  }
};

describe('selector ranking matches the reference', () => {
  it('1. data-testid first', async () => {
    const list = await candidates(
      '<button data-testid="save" id="save-btn">Save</button>',
      'button',
    );
    expect(list[0]).toBe('[data-testid="save"]');
    expect(list[1]).toBe('#save-btn');
    await expectAllFind(list, 'button');
  });

  it('2. a stable, unique id', async () => {
    const list = await candidates('<input id="email" name="email">', 'input');
    expect(list.slice(0, 2)).toEqual(['#email', '[name="email"]']);
  });

  it('3. an Angular form control name, when unique', async () => {
    const list = await candidates('<input formcontrolname="city" name="town">', 'input');
    expect(list.slice(0, 2)).toEqual(['[formcontrolname="city"]', '[name="town"]']);
  });

  it('4. a unique name attribute', async () => {
    const list = await candidates('<input name="zip"><input name="zip2">', 'input');
    expect(list[0]).toBe('[name="zip"]');
  });

  it('5. a unique aria-label, tag-qualified when the label repeats', async () => {
    expect((await candidates('<button aria-label="Close dialog">x</button>', 'button'))[0]).toBe(
      '[aria-label="Close dialog"]',
    );
    const list = await candidates(
      '<div aria-label="Menu"></div><button aria-label="Menu">≡</button>',
      'button',
    );
    expect(list[0]).toBe('button[aria-label="Menu"]');
    await expectAllFind(list, 'button');
  });

  it('6. a short, unique title (icon-only buttons)', async () => {
    const list = await candidates('<button title="Settings"><svg></svg></button>', 'button');
    expect(list[0]).toBe('button[title="Settings"]');
    const long = await candidates(
      `<button title="${'t'.repeat(61)}"><svg></svg></button>`,
      'button',
    );
    expect(long.some((s) => s.includes('[title='))).toBe(false);
  });

  it('7. a link by its address; empty, # and javascript: addresses are skipped', async () => {
    const list = await candidates('<a href="/docs?x=1">Docs</a>', 'a');
    expect(list[0]).toBe('a[href="/docs?x=1"]');
    for (const href of ['#', 'javascript:void(0)']) {
      const skipped = await candidates(`<a href="${href}">Top</a>`, 'a');
      expect(skipped.some((s) => s.startsWith('a[href'))).toBe(false);
    }
  });

  it('8. an input by type and placeholder', async () => {
    const list = await candidates('<input type="search" placeholder="Search docs">', 'input');
    expect(list[0]).toBe('input[type="search"][placeholder="Search docs"]');
  });

  it('9. a role with a unique accessible name', async () => {
    const list = await candidates(
      '<div role="tab">Billing</div><div role="tab">Usage</div>',
      'div',
    );
    expect(list[0]).toBe('role=tab[name="Billing"]');
    await expectAllFind(list, 'div');
  });

  it('10. a button by its text, without icon names', async () => {
    const list = await candidates(
      '<button class="back"><span class="material-icons">keyboard_backspace</span> Back</button>',
      'button',
    );
    expect(list).toContain('button.back:has-text("Back")');
    expect(list.join(' ')).not.toContain('keyboard_backspace');
    await expectAllFind(list, 'button');
  });

  it('11. the tag with up to two stable classes, when unique', async () => {
    const list = await candidates(
      '<div class="avatar picker round"></div><div class="avatar"></div>',
      'div.picker',
    );
    expect(list[0]).toBe('div.avatar.picker');
  });

  it('12. a path of ancestors, last', async () => {
    const list = await candidates(
      '<section><span>a</span><span>b</span></section><section><span>c</span></section>',
      'section span:nth-of-type(2)',
    );
    expect(list.at(-1)).toBe('main > section:nth-of-type(1) > span:nth-of-type(2)');
    await expectAllFind(list, 'section span:nth-of-type(2)');
  });

  it('keeps at most five', async () => {
    const list = await candidates(
      '<button data-testid="t" id="i" name="n" aria-label="A" title="T" class="c">Go</button>',
      'button',
    );
    expect(list).toHaveLength(5);
  });
});

it('generated ids and classes are skipped', async () => {
  const list = await candidates(
    '<button id="mat-option-57" class="ng-star-inserted mat-focused css-1x2y primary">Go</button>' +
      '<button id="7up">Other</button>',
    'button',
  );
  expect(list.join(' ')).not.toMatch(/mat-option-57|ng-star|mat-focused|css-1x2y/);
  expect(list).toContain('button.primary:has-text("Go")');
  const digit = await candidates('<button id="7up">Other</button>', 'button');
  expect(digit.join(' ')).not.toContain('#7up');
});

it('repeated buttons are scoped to their row', async () => {
  const table = `<table><tbody>
    <tr><td>Acme Corp</td><td><button class="delete">Delete</button></td></tr>
    <tr><td>Globex</td><td><button class="delete">Delete</button></td></tr>
  </tbody></table>`;
  const target = 'tr:nth-of-type(2) button';
  const list = await candidates(table, target);
  expect(list[0]).toBe('tr:has-text("Globex") button.delete:has-text("Delete")');
  expect(list).not.toContain('button.delete:has-text("Delete")');
  expect(list).not.toContain('role=button[name="Delete"]');
  await expectAllFind(list, target);

  // Cards: a class ending in -card is a row.
  const cards = `<div class="shop-card"><h3>North</h3><button>Open</button></div>
    <div class="shop-card"><h3>South</h3><button>Open</button></div>`;
  const card = await candidates(cards, 'div.shop-card:nth-of-type(2) button');
  expect(card[0]).toBe('div.shop-card:has-text("South") button:has-text("Open")');
  await expectAllFind(card, 'div.shop-card:nth-of-type(2) button');
});
