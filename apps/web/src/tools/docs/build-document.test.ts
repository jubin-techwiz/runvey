import { describe, expect, it } from 'vitest';
import { buildDocument, markdownToHtml } from './build-document.ts';

describe('buildDocument', () => {
  it('Markdown headings, tables and code render', () => {
    const md = [
      '# Release notes',
      '',
      'Some **bold**, *italic* and `code` with a [link](#install).',
      '',
      '## Install',
      '',
      '| Step | What |',
      '| --- | --- |',
      '| 1 | Download |',
      '',
      '```bash',
      'npm i <pkg>',
      '```',
      '',
      '- one',
      '- two',
      '',
      '1. first',
      '2. second',
      '',
      '> quoted',
      '',
      '---',
    ].join('\n');
    expect(markdownToHtml(md)).toBe(
      [
        '<h1 id="release-notes">Release notes</h1>',
        '<p>Some <strong>bold</strong>, <em>italic</em> and <code>code</code> with a <a href="#install">link</a>.</p>',
        '<h2 id="install">Install</h2>',
        '<table><thead><tr><th>Step</th><th>What</th></tr></thead><tbody><tr><td>1</td><td>Download</td></tr></tbody></table>',
        '<pre><code class="language-bash">npm i &lt;pkg&gt;</code></pre>',
        '<ul><li>one</li><li>two</li></ul>',
        '<ol><li>first</li><li>second</li></ol>',
        '<blockquote><p>quoted</p></blockquote>',
        '<hr>',
      ].join('\n'),
    );
  });

  it('a heading with angle brackets is slugged from its text, which shows as typed', () => {
    expect(markdownToHtml('# Map<String>')).toBe('<h1 id="map-string">Map&lt;String&gt;</h1>');
  });

  it('mermaid stays as code', () => {
    expect(markdownToHtml('```mermaid\ngraph TD; A-->B\n```')).toBe(
      '<pre><code class="language-mermaid">graph TD; A--&gt;B</code></pre>',
    );
  });

  it('raw HTML in Markdown is shown as text', () => {
    expect(markdownToHtml('<script>x</script>')).toBe('<p>&lt;script&gt;x&lt;/script&gt;</p>');
  });

  it('a Markdown link to a web page keeps its address in the document', () => {
    const doc = buildDocument(
      'See [the runbook](https://example.com/runbook).',
      'markdown',
      'Notes',
    );
    expect(doc).toContain('<a href="https://example.com/runbook">the runbook</a>');
  });

  it('a complete document with a print stylesheet and the title', () => {
    const doc = buildDocument('# Hi', 'markdown', 'My <notes>');
    expect(doc.startsWith('<!doctype html>')).toBe(true);
    expect(doc).toContain('<title>My &lt;notes&gt;</title>');
    expect(doc).toContain('<style>');
    expect(doc).toContain('@page');
    expect(doc).toContain('<h1 id="hi">Hi</h1>');
    expect(doc).not.toMatch(/var\(--/);
  });

  it('HTML input is sanitised', () => {
    const doc = buildDocument(
      '<h1 onclick="x()">T</h1><script>alert(1)</script><img src="https://t.test/p.gif">',
      'html',
      'T',
    );
    expect(doc).toContain('<h1>T</h1>');
    expect(doc).not.toContain('script');
    expect(doc).not.toContain('t.test');
  });
});
