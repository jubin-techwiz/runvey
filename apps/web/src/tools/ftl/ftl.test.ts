// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${…} here is FreeMarker syntax under test, not a JavaScript template.
import { describe, expect, it } from 'vitest';
import { renderFtl } from './ftl.ts';

const html = (t: string, data: unknown = {}) => renderFtl(t, data).html;
const warnings = (t: string, data: unknown = {}) =>
  renderFtl(t, data).warnings.map((w) => `${w.line}: ${w.message}`);

describe('renderFtl', () => {
  it('interpolates, with paths and indexes', () => {
    expect(
      html('Hi ${user.name}, order ${orders[1].id}.', {
        user: { name: 'Ada' },
        orders: [{ id: 1 }, { id: 2 }],
      }),
    ).toBe('Hi Ada, order 2.');
  });

  it('defaults with ! and existence with ??', () => {
    expect(html('${nick!"friend"} ${nick!} ${(user.nick)!"x"}', { user: {} })).toBe('friend  x');
    expect(
      html('<#if user??>yes<#else>no</#if> <#if ghost??>yes<#else>no</#if>', { user: 1 }),
    ).toBe('yes no');
  });

  it('missing value without a default is a warning and empty', () => {
    const r = renderFtl('<p>\n${user.name}</p>', { user: {} });
    expect(r.html).toBe('<p>\n</p>');
    expect(r.warnings).toEqual([
      { line: 2, message: 'user.name is missing. Add a default, as in ${user.name!""}.' },
    ]);
  });

  it('if, elseif and else with comparisons and logic', () => {
    const t =
      '<#if n gt 10>big<#elseif n == 5 && ok>five<#elseif n lt 0 || !ok>odd<#else>small</#if>';
    expect(html(t, { n: 11, ok: true })).toBe('big');
    expect(html(t, { n: 5, ok: true })).toBe('five');
    expect(html(t, { n: -1, ok: true })).toBe('odd');
    expect(html(t, { n: 2, ok: true })).toBe('small');
    expect(html('<#if ((a + b) >= 3) && name != "x">y</#if>', { a: 1, b: 2, name: 'z' })).toBe('y');
  });

  it('list with ?index and ?has_next, and an else for empty lists', () => {
    const t = '<#list items as it>${it?index}:${it.sku}<#if it?has_next>, </#if></#list>';
    expect(html(t, { items: [{ sku: 'A' }, { sku: 'B' }] })).toBe('0:A, 1:B');
    expect(html('<#list xs as x>${x}<#else>none</#list>', { xs: [] })).toBe('none');
  });

  it('assign', () => {
    expect(
      html('<#assign total = price * 2><#assign who = "Ada">${who}: ${total}', { price: 4.5 }),
    ).toBe('Ada: 9');
  });

  it('comments are dropped', () => {
    expect(html('a<#-- ${secret} <#if> -->b', {})).toBe('ab');
  });

  it.each([
    ['${s?upper_case}', 'ÉCOLE'],
    ['${s?lower_case}', 'école'],
    ['${s?cap_first}', 'École'],
    ['${pad?trim}', 'x'],
    ['${s?length} ${xs?length}', '5 3'],
    ['${n?c} ${b?c}', '1234.5 true'],
    ['${n?string} ${b?string("yes", "no")}', '1234.5 yes'],
  ])('%s', (t, out) => {
    expect(html(t, { s: 'école', pad: '  x ', xs: [1, 2, 3], n: 1234.5, b: true })).toBe(out);
  });

  it('output is escaped', () => {
    const data = { v: '<b>"Tom" & \'Jerry\'</b>' };
    expect(html('${v}', data)).toBe('&lt;b&gt;&quot;Tom&quot; &amp; &#39;Jerry&#39;&lt;/b&gt;');
    expect(html('${v?html}', data)).toBe(
      '&lt;b&gt;&quot;Tom&quot; &amp; &#39;Jerry&#39;&lt;/b&gt;',
    );
    expect(html('${v?no_esc}', data)).toBe('<b>"Tom" & \'Jerry\'</b>');
    // The template's own markup is the page, as written.
    expect(html('<b>${"a<b"}</b>')).toBe('<b>a&lt;b</b>');
  });

  it('unsupported directives are warned, not run', () => {
    const t = [
      '<#macro greet>hi</#macro>',
      '<#include "/etc/passwd">',
      '${x?eval}',
      '${x?api.foo}',
      '<@greet/>',
    ].join('\n');
    const r = renderFtl(t, { x: '1+1' });
    expect(r.warnings.map((w) => `${w.line}: ${w.message}`)).toEqual([
      "1: <#macro> isn't supported here, so it's shown as text.",
      "1: </#macro> isn't supported here, so it's shown as text.",
      "2: <#include> isn't supported here, so it's shown as text.",
      "3: ?eval isn't supported here, so the value is left empty.",
      "4: ?api isn't supported here, so the value is left empty.",
      "5: <@greet> (a macro call) isn't supported here, so it's shown as text.",
    ]);
    expect(r.html).toContain('&lt;#macro greet&gt;hi&lt;/#macro&gt;');
    expect(r.html).toContain('&lt;#include &quot;/etc/passwd&quot;&gt;');
    expect(r.html).not.toContain('2');
  });

  it('10,001 iterations stop with a warning', () => {
    const r = renderFtl('<#list xs as x>.</#list>', {
      xs: Array.from({ length: 10_001 }, (_, i) => i),
    });
    expect(r.html).toHaveLength(10_000);
    expect(r.warnings).toEqual([{ line: 1, message: 'Stopped after 10,000 loop repetitions.' }]);
  });

  it('nesting deeper than 20 levels stops with a warning', () => {
    const t = `${'<#if true>'.repeat(21)}x${'</#if>'.repeat(21)}`;
    const r = renderFtl(t, {});
    expect(r.html).not.toContain('x</');
    expect(warnings(t)).toContain(
      "1: Nesting deeper than 20 levels isn't run. The rest is shown as text.",
    );
  });

  it('an unclosed directive and a bad expression are warnings, never a throw', () => {
    expect(warnings('<#if a>x', { a: true })).toEqual(['1: <#if> is never closed with </#if>.']);
    expect(warnings('${a +}', {})).toEqual(['1: The expression "a +" couldn\'t be read.']);
    expect(warnings('${"a"?frobnicate}', {})).toEqual([
      "1: ?frobnicate isn't supported here, so the value is left empty.",
    ]);
  });

  it('hostile input neither throws nor hangs', () => {
    const deep = `\${${'('.repeat(10_000)}1${')'.repeat(10_000)}}`;
    expect(warnings(deep)[0]).toMatch(/couldn't be read/);
    expect(() => renderFtl('${"never closed', {})).not.toThrow();
    expect(() => renderFtl('<#if "a>b', {})).not.toThrow();
    expect(() => renderFtl('${', {})).not.toThrow();
    // 20 nested loops of 10 would be 10^20 repetitions; the cap stops it.
    const xs = Array.from({ length: 10 }, (_, i) => i);
    const nested = `${Array.from({ length: 20 }, (_, i) => `<#list xs as x${i}>`).join('')}.${'</#list>'.repeat(20)}`;
    const started = Date.now();
    const r = renderFtl(nested, { xs });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r.warnings.map((w) => w.message)).toContain('Stopped after 10,000 loop repetitions.');
  });
});
