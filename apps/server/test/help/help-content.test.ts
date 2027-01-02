import { describe, expect, it } from 'vitest';
import { helpDir, loadHelp } from '../../src/help/help-content.ts';
import { article, writeHelp } from './fixture.ts';

const base = { title: 'X', summary: 'S', collection: 'tools', type: 'reference' };

describe('loadHelp', () => {
  it('loads articles, sections and anchors', () => {
    const lib = loadHelp(writeHelp());
    expect(lib.problems).toEqual([]);
    const a = lib.article('install');
    expect(a?.title).toBe('Install Runvey');
    expect(a?.sections).toEqual([
      { anchor: 'start-the-containers', title: 'Start the containers' },
      { anchor: 'sign-in-for-the-first-time', title: 'Sign in for the first time' },
    ]);
    expect(a?.related.map((r) => r.id)).toEqual(['schedules']);
    expect(a?.markdown).toContain('## Start the containers');
    expect(a?.markdown).not.toContain('collection:');
  });

  it('the text before the first heading is a section', () => {
    const lib = loadHelp(writeHelp());
    const intro = lib.sections.find((s) => s.articleId === 'install' && s.anchor === null);
    expect(intro?.text).toContain('one container next to Postgres');
    expect(intro?.title).toBeNull();
    expect(lib.sections.filter((s) => s.articleId === 'install')).toHaveLength(3);
    expect(lib.sections.find((s) => s.anchor === 'start-the-containers')?.keywords).toEqual([
      'docker',
      'compose',
    ]);
  });

  it('summaries are ordered by collection order, then order, then title', () => {
    const lib = loadHelp(
      writeHelp({
        'articles/tools/aaa.md': article({ id: 'aaa', ...base, title: 'Aaa', order: '2' }),
        'articles/tools/zzz.md': article({ id: 'zzz', ...base, title: 'Zzz', order: '1' }),
      }),
    );
    expect(lib.index.articles.map((a) => a.id)).toEqual([
      'install',
      'schedules',
      'base64',
      'zzz',
      'aaa',
    ]);
    expect(lib.index.collections.map((c) => c.key)).toEqual([
      'getting-started',
      'automation',
      'tools',
    ]);
    expect(lib.index.types).toContain('how-to');
    expect(lib.index.screens).toEqual([
      { route: '/automation', tab: null, articles: ['schedules'] },
      { route: '/tools/$toolId', tab: null, articles: ['base64'] },
    ]);
  });

  const skipped = (name: string, text: string, reason: RegExp) => {
    const lib = loadHelp(writeHelp({ [`articles/tools/${name}.md`]: text }));
    const problem = lib.problems.find((p) => p.includes(`${name}.md`));
    expect(problem).toMatch(reason);
    return lib;
  };

  it('front matter missing a field skips the article', () => {
    const lib = skipped(
      'nosummary',
      article({ id: 'nosummary', title: 'T', collection: 'tools', type: 'reference' }),
      /summary/,
    );
    expect(lib.article('nosummary')).toBeUndefined();
  });

  it('no front matter skips the article', () => {
    skipped('plain', '## Just text\n', /front matter/);
  });

  it('an unknown collection skips the article', () => {
    const lib = skipped(
      'badcol',
      article({ id: 'badcol', ...base, collection: 'nowhere' }),
      /collection "nowhere"/,
    );
    expect(lib.article('badcol')).toBeUndefined();
  });

  it('an unknown type skips the article', () => {
    skipped('badtype', article({ id: 'badtype', ...base, type: 'essay' }), /type/);
  });

  it('a duplicate id skips the second article', () => {
    const lib = skipped('dupe', article({ id: 'base64', ...base }), /duplicate id "base64"/);
    expect(lib.article('base64')?.title).toBe('Base64 Encoder / Decoder');
  });

  it('the reserved id ask skips the article', () => {
    skipped('ask', article({ id: 'ask', ...base }), /reserved/);
  });

  it('raw HTML skips the article, but HTML in code does not', () => {
    const lib = skipped(
      'html',
      article({ id: 'html', ...base }, '## A\n\n<div>hi</div>\n'),
      /raw HTML/,
    );
    expect(lib.article('html')).toBeUndefined();
    const ok = loadHelp(
      writeHelp({
        'articles/tools/code.md': article(
          { id: 'code', ...base },
          '## A\n\nUse `<div>` or\n\n```html\n<p>x</p>\n```\n',
        ),
      }),
    );
    expect(ok.problems).toEqual([]);
  });

  it('a link to a missing article is a problem', () => {
    skipped(
      'link',
      article({ id: 'link', ...base }, '## A\n\nSee [x](/help/nope).\n'),
      /link to \/help\/nope/,
    );
  });

  it('a link to a missing anchor is a problem', () => {
    skipped(
      'anchor',
      article({ id: 'anchor', ...base }, '## A\n\nSee [x](/help/base64#nope).\n'),
      /base64#nope/,
    );
  });

  it('related naming a missing id is a problem and is dropped', () => {
    const lib = skipped(
      'rel',
      article({ id: 'rel', ...base, related: '[ghost, base64]' }),
      /related "ghost"/,
    );
    expect(lib.article('rel')?.related.map((r) => r.id)).toEqual(['base64']);
  });

  it('a screen naming a missing article is a problem', () => {
    const lib = loadHelp(
      writeHelp({
        'screens.json': JSON.stringify([{ route: '/runs', tab: null, articles: ['ghost'] }]),
      }),
    );
    expect(lib.problems.join('\n')).toMatch(/screens.json.*\/runs.*ghost/);
  });

  it('a missing help folder gives an empty library, not a throw', () => {
    const lib = loadHelp('/nonexistent/runvey-help');
    expect(lib.index.articles).toEqual([]);
    expect(lib.problems[0]).toMatch(/collections.json/);
  });

  it('a bad collections.json gives an empty library with the problem', () => {
    const lib = loadHelp(writeHelp({ 'collections.json': '{nope' }));
    expect(lib.index.articles).toEqual([]);
    expect(lib.problems[0]).toMatch(/collections.json/);
  });

  it('finds the shipped help folder', () => {
    expect(helpDir()).toMatch(/apps\/server\/help$/);
  });
});
