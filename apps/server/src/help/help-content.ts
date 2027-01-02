import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type HelpArticle,
  type HelpArticleSummary,
  HelpArticleType,
  type HelpCollection,
  type HelpIndex,
  type HelpScreen,
} from '@runvey/contracts';
import { parse as parseYaml } from 'yaml';

// Help articles ship with the product (apps/server/help, copied into the image), so help always
// matches the running version. Loading never throws: a bad article is skipped and named in
// `problems` (logged at start-up, and a test fails on any), so help can't stop the server.

// One searchable and citable piece of an article: the text before its first `##` heading (anchor
// null), or one `##` section.
export type HelpSection = {
  articleId: string;
  articleTitle: string;
  anchor: string | null;
  title: string | null;
  text: string;
  keywords: string[];
};

export type HelpLibrary = {
  index: HelpIndex;
  article(id: string): HelpArticle | undefined;
  sections: HelpSection[];
  problems: string[];
};

const RESERVED = new Set(['ask']);
const ID = /^[a-z0-9][a-z0-9-]*$/;
const HERE = path.dirname(fileURLToPath(import.meta.url));

// apps/server/help in a checkout (from src/help) and /app/help in the image (from dist/help).
export function helpDir(): string {
  return path.resolve(HERE, '../../help');
}

// GitHub-style heading anchors: lower case, punctuation dropped, spaces to hyphens.
export function anchorOf(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s/g, '-');
}

type Parsed = {
  file: string;
  summary: HelpArticleSummary;
  order: number;
  keywords: string[];
  related: string[];
  markdown: string;
  sections: { anchor: string | null; title: string | null; text: string }[];
};

// Fenced code blocks and inline code, blanked so their contents aren't read as HTML, links or
// headings.
const withoutCode = (md: string) =>
  md.replace(/^```[\s\S]*?^```/gm, (m) => m.replace(/[^\n]/g, ' ')).replace(/`[^`\n]*`/g, '``');

const RAW_HTML = /<\/?[A-Za-z][\w-]*(\s[^<>]*)?\/?>/;
const HELP_LINK = /\]\(\/help\/([^)#\s]+)(?:#([^)\s]+))?\)/g;

function splitSections(body: string): Parsed['sections'] {
  const code = withoutCode(body).split('\n');
  const lines = body.split('\n');
  const out: Parsed['sections'] = [];
  let current: { anchor: string | null; title: string | null; lines: string[] } = {
    anchor: null,
    title: null,
    lines: [],
  };
  const seen = new Map<string, number>();
  const flush = () => {
    const text = current.lines.join('\n').trim();
    if (current.title !== null || text)
      out.push({ anchor: current.anchor, title: current.title, text });
  };
  lines.forEach((line, i) => {
    const heading = /^## +(.+?)\s*$/.exec(code[i] ?? '');
    if (heading?.[1]) {
      flush();
      const title = line.replace(/^## +/, '').trim();
      const base = anchorOf(title);
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      current = { anchor: n ? `${base}-${n}` : base, title, lines: [] };
    } else current.lines.push(line);
  });
  flush();
  return out;
}

const strings = (v: unknown): string[] | null =>
  v === undefined ? [] : Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : null;

function parseArticle(
  file: string,
  text: string,
  collections: Set<string>,
): { ok: Parsed } | { problem: string } {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, '\n'));
  if (!m) return { problem: 'no front matter (--- … --- at the top)' };
  let front: unknown;
  try {
    front = parseYaml(m[1] ?? '');
  } catch (err) {
    return { problem: `front matter isn't valid YAML: ${(err as Error).message.split('\n')[0]}` };
  }
  if (typeof front !== 'object' || front === null) return { problem: 'front matter is empty' };
  const f = front as Record<string, unknown>;
  for (const key of ['id', 'title', 'summary', 'collection', 'type'])
    if (typeof f[key] !== 'string' || !(f[key] as string).trim())
      return { problem: `front matter needs a "${key}"` };
  const id = f.id as string;
  if (!ID.test(id)) return { problem: `id "${id}" must be lower case letters, digits and hyphens` };
  if (RESERVED.has(id)) return { problem: `id "${id}" is reserved` };
  const collection = f.collection as string;
  if (!collections.has(collection))
    return { problem: `collection "${collection}" isn't in collections.json` };
  const type = HelpArticleType.safeParse(f.type);
  if (!type.success)
    return {
      problem: `type "${String(f.type)}" isn't one of ${HelpArticleType.options.join(', ')}`,
    };
  const order = f.order === undefined ? 100 : f.order;
  if (typeof order !== 'number') return { problem: 'order must be a number' };
  const keywords = strings(f.keywords);
  const related = strings(f.related);
  if (!keywords) return { problem: 'keywords must be a list of words' };
  if (!related) return { problem: 'related must be a list of article ids' };
  const body = (m[2] ?? '').trim();
  const html = RAW_HTML.exec(withoutCode(body));
  if (html) return { problem: `raw HTML isn't allowed (${html[0].slice(0, 40)})` };
  return {
    ok: {
      file,
      summary: {
        id,
        title: (f.title as string).trim(),
        summary: (f.summary as string).trim(),
        collection,
        type: type.data,
      },
      order,
      keywords,
      related,
      markdown: `${body}\n`,
      sections: splitSections(body),
    },
  };
}

function listMarkdown(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => path.join(dir, f));
}

function readCollections(dir: string): HelpCollection[] {
  const raw: unknown = JSON.parse(fs.readFileSync(path.join(dir, 'collections.json'), 'utf8'));
  const list = (raw as { collections?: unknown }).collections;
  if (!Array.isArray(list)) throw new Error('needs a "collections" list');
  return list.map((c: unknown, i) => {
    const x = c as Record<string, unknown>;
    if (typeof x.key !== 'string' || typeof x.title !== 'string' || typeof x.order !== 'number')
      throw new Error(`entry ${i + 1} needs key, title and order`);
    return { key: x.key, title: x.title, order: x.order };
  });
}

function readScreens(dir: string, problems: string[]): HelpScreen[] {
  const file = path.join(dir, 'screens.json');
  if (!fs.existsSync(file)) return [];
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(raw)) throw new Error('must be a list');
    return raw.map((s: unknown, i) => {
      const x = s as Record<string, unknown>;
      const articles = strings(x.articles);
      if (typeof x.route !== 'string' || !articles)
        throw new Error(`entry ${i + 1} needs route and articles`);
      return { route: x.route, tab: typeof x.tab === 'string' ? x.tab : null, articles };
    });
  } catch (err) {
    problems.push(`screens.json: ${(err as Error).message}`);
    return [];
  }
}

const EMPTY: HelpIndex = {
  collections: [],
  types: [...HelpArticleType.options],
  articles: [],
  screens: [],
};

export function loadHelp(dir: string): HelpLibrary {
  const problems: string[] = [];
  let collections: HelpCollection[];
  try {
    collections = readCollections(dir);
  } catch (err) {
    problems.push(`collections.json: ${(err as Error).message}`);
    return { index: EMPTY, article: () => undefined, sections: [], problems };
  }
  const keys = new Set(collections.map((c) => c.key));
  const byId = new Map<string, Parsed>();
  for (const file of listMarkdown(path.join(dir, 'articles'))) {
    const rel = path.relative(dir, file);
    const result = parseArticle(rel, fs.readFileSync(file, 'utf8'), keys);
    if ('problem' in result) problems.push(`${rel}: ${result.problem}`);
    else if (byId.has(result.ok.summary.id))
      problems.push(
        `${rel}: duplicate id "${result.ok.summary.id}" (also ${byId.get(result.ok.summary.id)?.file})`,
      );
    else byId.set(result.ok.summary.id, result.ok);
  }

  // Cross-references: reported, and the broken reference dropped; the article stays.
  for (const a of byId.values()) {
    for (const match of withoutCode(a.markdown).matchAll(HELP_LINK)) {
      const [, id, anchor] = match;
      const target = id ? byId.get(id) : undefined;
      if (!target) problems.push(`${a.file}: link to /help/${id} (no such article)`);
      else if (anchor && !target.sections.some((s) => s.anchor === anchor))
        problems.push(`${a.file}: link to /help/${id}#${anchor} (no such section)`);
    }
    for (const r of a.related.filter((r) => !byId.has(r)))
      problems.push(`${a.file}: related "${r}" (no such article)`);
    a.related = a.related.filter((r) => byId.has(r));
  }
  const screens = readScreens(dir, problems).map((s) => {
    for (const id of s.articles.filter((id) => !byId.has(id)))
      problems.push(
        `screens.json: ${s.route}${s.tab ? `?tab=${s.tab}` : ''} lists "${id}" (no such article)`,
      );
    return { ...s, articles: s.articles.filter((id) => byId.has(id)) };
  });

  const rank = new Map(collections.map((c) => [c.key, c.order]));
  const sorted = [...byId.values()].sort(
    (x, y) =>
      (rank.get(x.summary.collection) ?? 0) - (rank.get(y.summary.collection) ?? 0) ||
      x.order - y.order ||
      x.summary.title.localeCompare(y.summary.title),
  );
  const summaries = sorted.map((a) => a.summary);
  const articles = new Map<string, HelpArticle>(
    sorted.map((a) => [
      a.summary.id,
      {
        ...a.summary,
        markdown: a.markdown,
        sections: a.sections.flatMap((s) =>
          s.anchor && s.title ? [{ anchor: s.anchor, title: s.title }] : [],
        ),
        related: a.related.flatMap((r) => {
          const t = byId.get(r);
          return t ? [t.summary] : [];
        }),
      },
    ]),
  );
  const sections: HelpSection[] = sorted.flatMap((a) =>
    a.sections.map((s) => ({
      articleId: a.summary.id,
      articleTitle: a.summary.title,
      anchor: s.anchor,
      title: s.title,
      text: s.text,
      keywords: a.keywords,
    })),
  );
  return {
    index: {
      collections: [...collections].sort((a, b) => a.order - b.order),
      types: [...HelpArticleType.options],
      articles: summaries,
      screens,
    },
    article: (id) => articles.get(id),
    sections,
    problems,
  };
}
