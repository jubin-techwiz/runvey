import {
  AI_EFFORT,
  type HelpArticleSummary,
  type HelpAskEvent,
  type HelpAskRequest,
  type HelpCitation,
} from '@runvey/contracts';
import { untrusted } from '../ai/delimit.ts';
import { aiMessage } from '../ai/errors.ts';
import { HELP_ASK_SYSTEM, NOT_COVERED } from '../ai/prompts/help-ask.ts';
import { AiCallError, type AiCallResult } from '../ai/providers/types.ts';
import type { AiRunner, PreparedCall } from '../ai/run-ai.ts';
import { rateLimited } from '../errors.ts';
import type { RateWindow } from '../util/rate-window.ts';
import type { HelpLibrary, HelpSection } from './help-content.ts';
import { type HelpSearch, tokens } from './help-search.ts';

const SECTIONS = 6;
const CLOSEST = 3;
const MAX_TOKENS = 2000;
const HISTORY_ANSWER_BYTES = 4096;
// A citation still arriving ("[1", " [12") is held until its "]", within this many characters.
const CITATION_CHARS = 8;

export type HelpAskTurn = {
  prepared: PreparedCall;
  workspaceId: string;
  userId: string;
  req: HelpAskRequest;
  sections: HelpSection[];
  screenArticles: string[];
};

const label = (s: HelpSection) => (s.title ? `${s.articleTitle} — ${s.title}` : s.articleTitle);

// The first bytes of text (UTF-8), cut on a character boundary.
function capBytes(text: string, max: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= max) return text;
  let out = '';
  let used = 0;
  for (const ch of text) {
    used += encoder.encode(ch).length;
    if (used > max) break;
    out += ch;
  }
  return out;
}

// How much of the buffered text can go out now: not a trailing space (a dropped citation takes
// its space with it), not a citation still arriving, not the start of the marker.
function safeCut(s: string): number {
  let cut = s.length;
  const open = s.lastIndexOf('[');
  if (open !== -1 && !s.includes(']', open) && s.length - open <= CITATION_CHARS) cut = open;
  for (let k = Math.min(NOT_COVERED.length, cut); k > 0; k--) {
    if (NOT_COVERED.startsWith(s.slice(cut - k, cut))) {
      cut -= k;
      break;
    }
  }
  while (cut > 0 && /\s/.test(s[cut - 1] ?? '')) cut--;
  return cut;
}

// Ask AI: answers how-to questions only from the help articles shipped with Runvey. It searches
// first and calls the model only when a section matched; the prompt holds those sections, the
// screen and the version, never workspace data. Gated, redacted and counted like every AI call.
export type HelpAskDeps = {
  runner: AiRunner;
  search: HelpSearch;
  library: HelpLibrary;
  version: string;
  // Questions per user: 20 in 15 minutes.
  limiter: RateWindow;
};

export class HelpAskService {
  private readonly deps: HelpAskDeps;

  constructor(deps: HelpAskDeps) {
    this.deps = deps;
  }

  // Everything that can fail with a plain HTTP error, before the stream starts.
  async open(workspaceId: string, userId: string, req: HelpAskRequest): Promise<HelpAskTurn> {
    const wait = this.deps.limiter.hit(userId);
    if (wait !== null) throw rateLimited(`Too many questions. Try again in ${wait} seconds.`);
    const prepared = await this.deps.runner.prepare(workspaceId, HELP_ASK_SYSTEM);
    const screenArticles = [
      ...new Set(
        this.deps.library.index.screens
          .filter((s) => s.route === req.screen)
          .flatMap((s) => s.articles),
      ),
    ];
    const sections = this.deps.search
      .search(req.question, { limit: SECTIONS, boostArticles: screenArticles })
      .map((h) => h.section);
    return { prepared, workspaceId, userId, req, sections, screenArticles };
  }

  async stream(
    turn: HelpAskTurn,
    signal: AbortSignal,
    emit: (e: HelpAskEvent) => void,
  ): Promise<void> {
    const { prepared, sections } = turn;
    if (!sections.length) {
      emit(this.notCovered(this.closestByTitle(turn)));
      return;
    }
    const call = {
      workspaceId: turn.workspaceId,
      userId: turn.userId,
      feature: 'help-ask' as const,
      providerId: prepared.providerId,
      model: prepared.model,
    };
    const valid = (n: number) => n >= 1 && n <= sections.length;
    const clean = (text: string) =>
      text
        .replace(/ ?\[(\d+)\]/g, (whole, n: string) => (valid(Number(n)) ? whole : ''))
        .replaceAll(` ${NOT_COVERED}`, '')
        .replaceAll(NOT_COVERED, '');
    let raw = '';
    let sent = 0;
    let decided = false;
    let answer = '';
    const flush = (final: boolean) => {
      const pending = raw.slice(sent);
      const cut = final ? pending.length : safeCut(pending);
      if (!cut) return;
      const text = clean(pending.slice(0, cut));
      sent += cut;
      if (!text) return;
      answer += text;
      emit({ event: 'delta', data: { text } });
    };
    const startedAt = performance.now();
    let done: AiCallResult | undefined;
    try {
      for await (const ev of prepared.client.stream({
        model: prepared.model,
        system: prepared.system,
        messages: [{ role: 'user', content: prepared.redact(this.context(turn)) }],
        effort: AI_EFFORT['help-ask'],
        maxTokens: MAX_TOKENS,
        feature: 'help-ask',
        signal,
      })) {
        if ('done' in ev) {
          done = ev.done;
          continue;
        }
        raw += ev.delta;
        if (!decided) {
          const start = raw.trimStart();
          if (start.length < NOT_COVERED.length) continue;
          decided = true;
          if (start.startsWith(NOT_COVERED)) continue;
        }
        if (!raw.trimStart().startsWith(NOT_COVERED)) flush(false);
      }
      const result = done ?? { text: raw, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
      await this.deps.runner.record(call, 'ok', startedAt, result);
      if (raw.trimStart().startsWith(NOT_COVERED)) {
        emit(this.notCovered(this.articles(sections.map((s) => s.articleId))));
        return;
      }
      flush(true);
      emit({
        event: 'done',
        data: { citations: this.citations(answer, sections), notCovered: false, closest: [] },
      });
    } catch (err) {
      if (err instanceof AiCallError) {
        await this.deps.runner.record(call, err.code, startedAt);
        emit({
          event: 'error',
          data: { code: err.code, message: aiMessage(err.code, err.status) },
        });
        return;
      }
      if (signal.aborted) {
        await this.deps.runner.record(call, 'cancelled', startedAt);
        return;
      }
      throw err;
    }
  }

  // The numbered sections, where the person is, the version, then what they typed.
  private context(turn: HelpAskTurn): string {
    const numbered = turn.sections.map((s, i) => `[${i + 1}] ${label(s)}\n${s.text.trim()}`);
    const history = turn.req.history
      .map((h) => `Q: ${h.question}\nA: ${capBytes(h.answer, HISTORY_ANSWER_BYTES)}`)
      .join('\n\n');
    return [
      `Help sections:\n\n${numbered.join('\n\n')}`,
      `Screen: ${turn.req.screen ?? 'unknown'}\nRunvey ${this.deps.version}`,
      ...(history ? [untrusted('history', history)] : []),
      untrusted('question', turn.req.question),
    ].join('\n\n');
  }

  private citations(answer: string, sections: HelpSection[]): HelpCitation[] {
    const seen = new Set<number>();
    const out: HelpCitation[] = [];
    for (const m of answer.matchAll(/\[(\d+)\]/g)) {
      const n = Number(m[1]);
      const s = sections[n - 1];
      if (!s || seen.has(n)) continue;
      seen.add(n);
      out.push({ n, articleId: s.articleId, anchor: s.anchor, title: label(s) });
    }
    return out.sort((a, b) => a.n - b.n);
  }

  // With nothing matched: articles whose title shares a word start with the question, else the
  // screen's own articles. Whole words would already have matched in the search.
  private closestByTitle(turn: HelpAskTurn): HelpArticleSummary[] {
    const stem = (w: string) => w.slice(0, 4);
    const asked = new Set(
      tokens(turn.req.question)
        .filter((w) => w.length >= 4)
        .map(stem),
    );
    const scored = this.deps.library.index.articles
      .map((a) => ({
        a,
        score: tokens(a.title).filter((w) => w.length >= 4 && asked.has(stem(w))).length,
      }))
      .filter((x) => x.score > 0)
      .sort((x, y) => y.score - x.score);
    if (scored.length) return scored.slice(0, CLOSEST).map((x) => x.a);
    return this.articles(turn.screenArticles);
  }

  private articles(ids: string[]): HelpArticleSummary[] {
    const byId = new Map(this.deps.library.index.articles.map((a) => [a.id, a]));
    return [...new Set(ids)]
      .map((id) => byId.get(id))
      .filter((a): a is HelpArticleSummary => a !== undefined)
      .slice(0, CLOSEST);
  }

  private notCovered(closest: HelpArticleSummary[]): HelpAskEvent {
    return { event: 'done', data: { citations: [], notCovered: true, closest } };
  }
}
