import type { HelpSearchHit } from '@runvey/contracts';
import type { HelpSection } from './help-content.ts';

// Keyword search over help sections (BM25), no AI. A section is what's found and cited. Titles and
// keywords count extra; setting names such as RUNVEY_MAX_BROWSER_SESSIONS are found as written;
// the last word of the query also matches as the start of a word, for search as you type.

const K1 = 1.2;
const B = 0.75;
const WEIGHT = { body: 1, sectionTitle: 2, articleTitle: 3, keywords: 3 };
const BOOST = 1.2;

// Words that say nothing about which article answers a question.
const STOP = new Set(
  'a an and are as at be but by can do does for from how i if in into is it its me my no not of on or so that the their then there these this to was we what when where which who why will with you your'.split(
    ' ',
  ),
);

const stem = (w: string) =>
  w.includes('_') || w.length <= 3
    ? w
    : w.endsWith('ies')
      ? `${w.slice(0, -3)}y`
      : w.endsWith('s') && !w.endsWith('ss')
        ? w.slice(0, -1)
        : w;

// Leading and trailing underscores go; by index, since a regex for the trailing run is
// quadratic on a long run of underscores inside a word.
const trimUnderscores = (w: string) => {
  let start = 0;
  let end = w.length;
  while (start < end && w[start] === '_') start++;
  while (end > start && w[end - 1] === '_') end--;
  return w.slice(start, end);
};

export function tokens(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []) {
    const word = trimUnderscores(raw);
    if (word.length < 2 || STOP.has(word)) continue;
    out.push(stem(word));
    if (word.includes('_'))
      for (const part of word.split('_'))
        if (part.length >= 2 && !STOP.has(part)) out.push(stem(part));
  }
  return out;
}

type Doc = { section: HelpSection; tf: Map<string, number>; length: number };

export class HelpSearch {
  private readonly docs: Doc[];
  private readonly df = new Map<string, number>();
  private readonly avgLength: number;

  constructor(sections: HelpSection[]) {
    this.docs = sections.map((section) => {
      const tf = new Map<string, number>();
      let length = 0;
      const add = (text: string, weight: number) => {
        for (const t of tokens(text)) {
          tf.set(t, (tf.get(t) ?? 0) + weight);
          length += weight;
        }
      };
      add(section.text, WEIGHT.body);
      add(section.title ?? '', WEIGHT.sectionTitle);
      add(section.articleTitle, WEIGHT.articleTitle);
      add(section.keywords.join(' '), WEIGHT.keywords);
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      return { section, tf, length };
    });
    this.avgLength = this.docs.reduce((n, d) => n + d.length, 0) / Math.max(1, this.docs.length);
  }

  search(
    q: string,
    opts: { limit?: number; boostArticles?: readonly string[] } = {},
  ): { section: HelpSection; score: number }[] {
    const words = [...new Set(tokens(q))];
    if (!words.length) return [];
    const last = tokens(q).at(-1) ?? '';
    // The last word as the start of a word, unless it is a whole word already.
    const expansions =
      last && !this.df.has(last) ? [...this.df.keys()].filter((t) => t.startsWith(last)) : [];
    const boost = new Set(opts.boostArticles ?? []);
    const scored = this.docs.map((d) => {
      let score = 0;
      for (const w of words) score += this.termScore(d, w);
      if (expansions.length) score += Math.max(0, ...expansions.map((t) => this.termScore(d, t)));
      if (score > 0 && boost.has(d.section.articleId)) score *= BOOST;
      return { section: d.section, score };
    });
    return scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, opts.limit ?? 10);
  }

  private termScore(d: Doc, term: string): number {
    const tf = d.tf.get(term);
    if (!tf) return 0;
    const df = this.df.get(term) ?? 0;
    const idf = Math.log(1 + (this.docs.length - df + 0.5) / (df + 0.5));
    return (idf * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * d.length) / this.avgLength));
  }
}

// Markdown as plain words: no emphasis marks, link targets, code ticks, headings or list markers.
export function plainText(md: string): string {
  return md
    .replace(/```[^\n]*\n?/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`#>|]/g, '')
    .replace(/^\s*(?:[-+]|\d+\.)\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const SNIPPET = 160;

export function toHit(s: { section: HelpSection }, q: string): HelpSearchHit {
  const text = plainText(s.section.text);
  const lower = text.toLowerCase();
  const words = (q.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((w) => !STOP.has(w));
  const at = Math.min(...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0), text.length);
  let start = at >= text.length ? 0 : Math.max(0, at - 50);
  if (start > 0) start = text.indexOf(' ', start) + 1 || start;
  let snippet = text.slice(start, start + SNIPPET - 2);
  if (start + snippet.length < text.length) snippet = `${snippet.replace(/\s+\S*$/, '')}…`;
  if (start > 0) snippet = `…${snippet}`;
  return {
    articleId: s.section.articleId,
    articleTitle: s.section.articleTitle,
    anchor: s.section.anchor,
    sectionTitle: s.section.title,
    snippet,
  };
}
