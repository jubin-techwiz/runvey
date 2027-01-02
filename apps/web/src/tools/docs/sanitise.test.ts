import { describe, expect, it } from 'vitest';
import { sanitiseHtml } from './sanitise.ts';

describe('sanitiseHtml', () => {
  it.each([
    ['<p>a</p><script>alert(1)</script>', '<p>a</p>'],
    [
      '<img src="data:image/png;base64,AAAA" onerror="alert(1)">',
      '<img src="data:image/png;base64,AAAA">',
    ],
    ['<a href="#intro" onclick="x()">Intro</a>', '<a href="#intro">Intro</a>'],
    ['<iframe src="https://example.com"></iframe><p>x</p>', '<p>x</p>'],
    ['<object data="x.swf"></object><embed src="x"><p>x</p>', '<p>x</p>'],
    ['<form action="https://evil.test"><input name="a"></form><p>x</p>', '<p>x</p>'],
    ['<meta http-equiv="refresh" content="0;url=https://evil.test"><p>x</p>', '<p>x</p>'],
    ['<link rel="stylesheet" href="https://evil.test/a.css"><p>x</p>', '<p>x</p>'],
    ['<base href="https://evil.test/"><p>x</p>', '<p>x</p>'],
  ])('removes %s', (input, output) => {
    expect(sanitiseHtml(input)).toBe(output);
  });

  it('remote src and unsafe href are dropped, the element kept', () => {
    expect(sanitiseHtml('<img src="https://tracker.test/p.gif" alt="x">')).toBe('<img alt="x">');
    expect(sanitiseHtml('<a href="javascript:alert(1)">x</a>')).toBe('<a>x</a>');
    expect(sanitiseHtml('<a href="file:///etc/passwd">x</a>')).toBe('<a>x</a>');
    const svg = sanitiseHtml(
      '<svg><use href="https://evil.test/s.svg#i"></use><image href="https://evil.test/i.png"></image></svg>',
    );
    expect(svg).not.toContain('evil.test');
  });

  it('a link keeps its web or email address, since following a link fetches nothing while rendering', () => {
    expect(sanitiseHtml('<a href="https://example.com/runbook">runbook</a>')).toBe(
      '<a href="https://example.com/runbook">runbook</a>',
    );
    expect(sanitiseHtml('<a href="http://example.com">site</a>')).toBe(
      '<a href="http://example.com">site</a>',
    );
    expect(sanitiseHtml('<a href="mailto:qa@example.com">mail</a>')).toBe(
      '<a href="mailto:qa@example.com">mail</a>',
    );
  });

  it('style @import and remote url() are removed', () => {
    const out = sanitiseHtml(
      '<style>@import url("https://evil.test/a.css"); h1 { color: red; background: url(https://evil.test/b.png) }</style><h1>T</h1>',
    );
    expect(out).not.toContain('@import');
    expect(out).not.toContain('evil.test');
    expect(out).toContain('color: red');
    expect(
      sanitiseHtml('<p style="background:url(https://evil.test/c.png);color:blue">x</p>'),
    ).toBe('<p style="color:blue">x</p>');
  });

  it('data: images kept', () => {
    const img = '<img src="data:image/svg+xml;base64,PHN2Zy8+" alt="logo">';
    expect(sanitiseHtml(img)).toBe(img);
  });
});
