import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { helpDir, loadHelp } from '../../src/help/help-content.ts';
import { HelpSearch } from '../../src/help/help-search.ts';

// The help that ships: these checks keep the real articles, screens.json and the web app's "Learn
// more" links in step with the app, so a renamed route, article or section fails here first.

const dir = helpDir();
const lib = loadHelp(dir);
const WEB = path.resolve(dir, '../../web/src');

// Signed-out pages have no help sheet.
const NO_HELP = new Set(['/login', '/setup', '/accept-invite']);

const normalise = (route: string) => (route.length > 1 ? route.replace(/\/$/, '') : route);

function appRoutes(): string[] {
  const tree = fs.readFileSync(path.join(WEB, 'routeTree.gen.ts'), 'utf8');
  const found = [...tree.matchAll(/fullPath: '([^']+)'/g)].map((m) => normalise(m[1] ?? ''));
  return [...new Set(found)].sort();
}

const shape = (route: string) => route.split('/').filter(Boolean);
const covers = (pattern: string, route: string) => {
  const p = shape(pattern);
  const r = shape(route);
  return p.length === r.length && p.every((seg, i) => seg.startsWith('$') || seg === r[i]);
};

function linkedIds(): Set<string> {
  const ids = new Set<string>();
  for (const summary of lib.index.articles) {
    const a = lib.article(summary.id);
    if (!a) continue;
    for (const m of a.markdown.matchAll(/\]\(\/help\/([^)#\s]+)/g))
      if (m[1] && m[1] !== a.id) ids.add(m[1]);
    for (const r of a.related) if (r.id !== a.id) ids.add(r.id);
  }
  return ids;
}

// [question, the article it should find first]
const QUESTIONS: [string, string][] = [
  ['how do I schedule a run', 'schedules'],
  ['why did my selector fail', 'selector-no-longer-matches'],
  ['how do I decode base64', 'base64'],
  ['what can Ask AI see', 'ask-ai'],
  ['import an OpenAPI file', 'import-an-api'],
  ['record a browser test', 'record-a-browser-test'],
  ['send an alert to Slack when a test fails', 'alerts'],
  ['start a run from CI with a token', 'ci'],
  ['compare two JSON responses', 'diff-studio'],
  ['explain a cron expression', 'cron-studio'],
  ['keep an API key secret', 'environments-and-secrets'],
  ['invite a teammate', 'members'],
  ['AI is unavailable', 'ai-unavailable'],
  ['keyboard shortcuts', 'keyboard-shortcuts'],
  ['copy a request as curl', 'code-snippet-generator'],
  ['convert markdown to PDF', 'document-converter'],
  ['preview a FreeMarker template', 'html-ftl-viewer'],
  ['install with Docker', 'install'],
  ['pass a value from one step to the next', 'variables-and-extracts'],
  ['a browser step failed', 'browser-step-failed'],
];

describe('the shipped help', () => {
  it('loads with no problems', () => {
    expect(lib.problems).toEqual([]);
  });

  it('every screen in screens.json is a route in the app', () => {
    const routes = new Set(appRoutes());
    const unknown = lib.index.screens.map((s) => s.route).filter((r) => !routes.has(r));
    expect(unknown).toEqual([]);
  });

  it('every signed-in route has a screen with at least one article', () => {
    const missing = appRoutes()
      .filter((r) => !NO_HELP.has(r))
      .filter((r) => !lib.index.screens.some((s) => s.route === r && s.articles.length > 0));
    expect(missing).toEqual([]);
  });

  it('a fixed route comes before a $param route that would also match it', () => {
    const screens = lib.index.screens;
    const late = screens.flatMap((s, i) =>
      s.route.includes('$')
        ? []
        : screens
            .slice(0, i)
            .filter((earlier) => earlier.route.includes('$') && covers(earlier.route, s.route))
            .map((earlier) => `${s.route} after ${earlier.route}`),
    );
    expect(late).toEqual([]);
  });

  it('every article is linked from another article or listed for a screen', () => {
    const linked = linkedIds();
    const listed = new Set(lib.index.screens.flatMap((s) => s.articles));
    const orphans = lib.index.articles
      .map((a) => a.id)
      .filter((id) => !linked.has(id) && !listed.has(id));
    expect(orphans).toEqual([]);
  });

  it('every "Learn more" topic names an article and section that exist', () => {
    const topics = fs.readFileSync(path.join(WEB, 'help/topics.ts'), 'utf8');
    const refs = [...topics.matchAll(/articleId: '([^']+)'(?:, anchor: '([^']+)')?/g)];
    expect(refs.length).toBeGreaterThanOrEqual(3);
    const broken = refs.flatMap(([, id, anchor]) => {
      const a = id ? lib.article(id) : undefined;
      if (!a) return [`${id} (no such article)`];
      if (anchor && !a.sections.some((s) => s.anchor === anchor))
        return [`${id}#${anchor} (no such section)`];
      return [];
    });
    expect(broken).toEqual([]);
  });

  it('common questions find their article first', () => {
    expect(QUESTIONS.length).toBeGreaterThanOrEqual(15);
    const search = new HelpSearch(lib.sections);
    const wrong = QUESTIONS.flatMap(([q, id]) => {
      const top = search.search(q, { limit: 1 })[0]?.section.articleId;
      return top === id ? [] : [`"${q}" → ${top ?? 'nothing'} (wanted ${id})`];
    });
    expect(wrong).toEqual([]);
  });
});
