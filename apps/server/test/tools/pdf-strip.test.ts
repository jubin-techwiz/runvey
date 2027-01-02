import { describe, expect, it } from 'vitest';
import { stripFetchingTags } from '../../src/tools/pdf.ts';

describe('stripFetchingTags', () => {
  it('removes meta refresh in its spellings and every link tag, keeping other tags', () => {
    const html = [
      '<meta charset="utf-8">',
      '<meta http-equiv="refresh" content="0; url=/a">',
      '<META HTTP-EQUIV=Refresh CONTENT="0;URL=/b">',
      "<meta http-equiv = ' refresh' content=0>",
      '<link rel="prefetch" href="/c">',
      '<LINK rel=stylesheet href=/d>',
      '<p>Text</p>',
    ].join('');
    expect(stripFetchingTags(html)).toBe('<meta charset="utf-8"><p>Text</p>');
  });

  it('stays fast on a long run of spaces inside a meta tag', () => {
    const html = `<meta http-equiv=${' '.repeat(100_000)}x>`;
    const start = performance.now();
    stripFetchingTags(html);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
