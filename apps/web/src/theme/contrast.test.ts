// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from './contrast.ts';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no ${selector} block in tokens.css`);
  const body = css.slice(start, css.indexOf('}', start));
  const vars: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    const [, name, value] = m;
    if (name && value) vars[name] = value;
  }
  return vars;
}

const themes = { light: block(':root'), dark: block(':root[data-theme="dark"]') };

describe.each(Object.entries(themes))('%s theme contrast', (_name, t) => {
  const c = (fg: string, bg: string) => {
    const a = t[fg];
    const b = t[bg];
    if (!a || !b) throw new Error(`missing token ${a ? bg : fg}`);
    return contrastRatio(a, b);
  };

  it('text on background is AAA', () => expect(c('text', 'background')).toBeGreaterThanOrEqual(7));
  it('muted text on background is AA', () =>
    expect(c('text-muted', 'background')).toBeGreaterThanOrEqual(4.5));
  it('muted text on surface is AA', () =>
    expect(c('text-muted', 'surface')).toBeGreaterThanOrEqual(4.5));
  it('accent foreground on accent is AA', () =>
    expect(c('accent-foreground', 'accent')).toBeGreaterThanOrEqual(4.5));
  it.each(['success', 'warning', 'danger', 'info'])('%s foreground is AA', (s) =>
    expect(c(`${s}-foreground`, s)).toBeGreaterThanOrEqual(4.5),
  );
  it('focus ring is visible', () => expect(c('focus', 'background')).toBeGreaterThanOrEqual(3));
  it('border is visible', () => expect(c('border', 'background')).toBeGreaterThanOrEqual(1.5));
});

describe('contrastRatio', () => {
  it('black on white is 21', () => expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1));
  it('is symmetric', () =>
    expect(contrastRatio('#336699', '#ffffff')).toBeCloseTo(
      contrastRatio('#ffffff', '#336699'),
      5,
    ));
});
