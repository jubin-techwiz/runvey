import { describe, expect, it } from 'vitest';
import { loadHelp } from '../../src/help/help-content.ts';
import { HelpSearch, toHit, tokens } from '../../src/help/help-search.ts';
import { article, writeHelp } from './fixture.ts';

const lib = loadHelp(
  writeHelp({
    'articles/tools/cron-studio.md': article(
      {
        id: 'cron-studio',
        title: 'Cron Studio',
        summary: 'Build cron expressions.',
        collection: 'tools',
        type: 'reference',
      },
      '## Explain an expression\n\nType an expression and read the plain-language explanation.\n\n## Use in a schedule\n\nThe badge says whether a **schedule** accepts it. See [schedules](/help/schedules).\n',
    ),
  }),
);
const search = new HelpSearch(lib.sections);
const ids = (q: string, opts?: Parameters<HelpSearch['search']>[1]) =>
  search.search(q, opts).map((r) => `${r.section.articleId}#${r.section.anchor}`);

describe('HelpSearch', () => {
  it('the title match ranks first', () => {
    expect(ids('schedule')[0]).toMatch(/^schedules#/);
  });

  it('a setting name is found as written', () => {
    expect(ids('RUNVEY_MAX_BROWSER_SESSIONS')[0]).toBe('install#start-the-containers');
  });

  it('the last word matches as a prefix', () => {
    expect(ids('decod')[0]).toBe('base64#decode');
    expect(ids('decod base')).toContain('base64#decode');
  });

  it('words in no article return nothing', () => {
    expect(ids('kubernetes operator')).toEqual([]);
    expect(ids('   ')).toEqual([]);
  });

  it('boosted articles win a tie', () => {
    const plain = ids('schedule');
    const boosted = ids('schedule', { boostArticles: ['cron-studio'] });
    expect(boosted.indexOf('cron-studio#use-in-a-schedule')).toBeLessThan(
      plain.indexOf('cron-studio#use-in-a-schedule'),
    );
  });

  it('keywords are searched', () => {
    expect(ids('nightly')[0]).toMatch(/^schedules#/);
  });

  it('respects the limit', () => {
    expect(search.search('the', { limit: 2 }).length).toBeLessThanOrEqual(2);
  });

  it('snippets contain no Markdown syntax', () => {
    const top = search.search('badge schedule')[0];
    if (!top) throw new Error('no hit');
    const hit = toHit(top, 'badge schedule');
    expect(hit.articleId).toBe('cron-studio');
    expect(hit.anchor).toBe('use-in-a-schedule');
    expect(hit.sectionTitle).toBe('Use in a schedule');
    expect(hit.snippet).toContain('badge');
    expect(hit.snippet).not.toMatch(/\*\*|\]\(|`|#/);
    expect(hit.snippet.length).toBeLessThanOrEqual(161);
  });

  it('a word with a long run of underscores is split quickly', () => {
    const word = `_a${'_'.repeat(100_000)}b_`;
    const start = performance.now();
    expect(tokens(word)[0]?.startsWith('a_')).toBe(true);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
