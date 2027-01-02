import type { HelpArticleSummary, HelpIndex, HelpSearchHit } from '@runvey/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import { Sparkles } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useAiPanel } from '@/app-shell/ai-panel-state.tsx';
import { HELP_BUTTON_ID } from '@/app-shell/help-button-id.ts';
import { useHotkey } from '@/lib/hotkeys.ts';
import { useRestoreFocus } from '@/lib/restore-focus.ts';
import { Input } from '@/ui/input.tsx';
import { Kbd } from '@/ui/kbd.tsx';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui/sheet.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import {
  formatReleaseDate,
  helpIndexQuery,
  TYPE_LABELS,
  useHelpSearch,
  whatsNewQuery,
} from './api.ts';
import { useHelp } from './help-state.tsx';
import { screenFor } from './screen-for.ts';
import { markWhatsNewSeen, useWhatsNewSeen } from './whats-new-seen.ts';

// The newest release in What's new, when the person hasn't seen it yet (for the Help button's dot).
export function useUnseenWhatsNew(): string | null {
  const { data } = useQuery(whatsNewQuery);
  const seen = useWhatsNewSeen();
  const latest = data?.releases[0]?.version ?? null;
  return latest && latest !== seen ? latest : null;
}

export const hitHref = (hit: Pick<HelpSearchHit, 'articleId' | 'anchor'>) =>
  `/help/${hit.articleId}${hit.anchor ? `#${hit.anchor}` : ''}`;

const collectionTitle = (index: HelpIndex | undefined, articleId: string) => {
  const key = index?.articles.find((a) => a.id === articleId)?.collection;
  return index?.collections.find((c) => c.key === key)?.title ?? '';
};

const ROW = 'grid gap-0.5 rounded-md px-2 py-2 text-sm hover:bg-surface-hover';

// The hits for a search, or the empty result with a way to ask AI.
export function HelpHits({
  query,
  index,
  onPick,
  onAsk,
}: {
  query: string;
  index: HelpIndex | undefined;
  onPick?: () => void;
  onAsk?: (question: string) => void;
}) {
  const search = useHelpSearch(query);
  if (search.isPending || search.q !== query.trim())
    return <Skeleton className="mx-2 h-16" role="status" aria-label="Searching help" />;
  if (search.isError)
    return <p className="px-2 text-sm text-danger">Couldn't search help. Try again.</p>;
  const hits = search.data.hits;
  if (!hits.length)
    return (
      <div className="grid gap-2 px-2 py-4 text-sm">
        <p className="font-medium">{`No articles match “${search.q}”`}</p>
        <p className="text-muted-text">
          Try fewer words, or ask AI. It answers only from these articles, and says so when they
          don't cover a question.
        </p>
        {onAsk ? (
          <button
            type="button"
            onClick={() => onAsk(search.q)}
            className="flex min-h-6 items-center gap-1 justify-self-start font-medium text-primary underline"
          >
            <Sparkles className="size-4" aria-hidden="true" />
            Ask AI about this
          </button>
        ) : null}
      </div>
    );
  return (
    <div className="grid gap-1">
      <p className="px-2 text-xs text-muted-text" aria-live="polite">
        {hits.length === 1 ? '1 result' : `${hits.length} results`}
      </p>
      {hits.map((hit) => (
        <Link
          key={`${hit.articleId}#${hit.anchor ?? ''}`}
          to={`/help/${hit.articleId}` as never}
          {...(hit.anchor ? { hash: hit.anchor } : {})}
          onClick={onPick}
          className={ROW}
        >
          <span className="font-medium text-text">{hit.articleTitle}</span>
          <span className="text-xs text-muted-text">
            {[collectionTitle(index, hit.articleId), hit.sectionTitle].filter(Boolean).join(' · ')}
            {hit.snippet ? ` — “${hit.snippet}”` : ''}
          </span>
        </Link>
      ))}
    </div>
  );
}

function ArticleRow({ article, onPick }: { article: HelpArticleSummary; onPick: () => void }) {
  return (
    <Link to={`/help/${article.id}` as never} onClick={onPick} className={ROW}>
      <span className="font-medium text-text">{article.title}</span>
      <span className="text-xs text-muted-text">{TYPE_LABELS[article.type]}</span>
    </Link>
  );
}

function SheetHome({ onPick }: { onPick: () => void }) {
  const index = useQuery(helpIndexQuery);
  const whatsNew = useQuery(whatsNewQuery);
  // What was seen before this visit: the chip stays while the sheet is open.
  const seenNow = useWhatsNewSeen();
  const [seenBefore] = useState(seenNow);
  const location = useLocation();
  const forPageId = useId();
  const newsId = useId();
  const latest = whatsNew.data?.releases[0]?.version;
  const isNew = latest !== undefined && latest !== seenBefore;
  // Opening the sheet is seeing What's new.
  useEffect(() => {
    if (latest) markWhatsNewSeen(latest);
  }, [latest]);
  const screen = index.data
    ? screenFor(location.pathname, location.search as Record<string, unknown>, index.data.screens)
    : undefined;
  const forPage = (screen?.articles ?? [])
    .map((id) => index.data?.articles.find((a) => a.id === id))
    .filter((a): a is HelpArticleSummary => a !== undefined);
  return (
    <div className="grid gap-5">
      {index.isPending ? <Skeleton className="mx-2 h-16" /> : null}
      {forPage.length ? (
        <section aria-labelledby={forPageId} className="grid gap-1">
          <h3 id={forPageId} className="px-2 text-xs font-semibold uppercase text-muted-text">
            For this page
          </h3>
          {forPage.map((a) => (
            <ArticleRow key={a.id} article={a} onPick={onPick} />
          ))}
        </section>
      ) : null}
      {whatsNew.data?.releases.length ? (
        <section aria-labelledby={newsId} className="grid gap-2 px-2">
          <div className="flex items-center gap-2">
            <h3 id={newsId} className="text-xs font-semibold uppercase text-muted-text">
              What's new
            </h3>
            {isNew ? (
              <span className="rounded-full border border-primary px-1.5 text-xs font-medium text-primary">
                New
              </span>
            ) : null}
          </div>
          {whatsNew.data.releases.map((r) => (
            <div key={r.version} className="grid gap-1 text-sm">
              <p className="font-medium">
                {r.version}
                {r.date ? (
                  <span className="font-normal text-muted-text">{` · ${formatReleaseDate(r.date)}`}</span>
                ) : null}
              </p>
              <ul className="list-disc pl-5 text-muted-text">
                {r.features.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}

// The Help sheet: search, this page's articles, What's new, Ask AI and the shortcuts. Opened by ?
// anywhere outside a text field, and by the top bar's Help button.
export function HelpSheet({ onShowShortcuts }: { onShowShortcuts: () => void }) {
  const { open, setOpen, query, setQuery } = useHelp();
  const ai = useAiPanel();
  const index = useQuery(helpIndexQuery);
  const restoreFocus = useRestoreFocus(open);
  const searchId = useId();
  useHotkey('shift+/', () => setOpen(true));
  const close = () => setOpen(false);
  // Ask AI in the panel's Help mode, with what was typed here as the question.
  const ask = (question?: string) => ai.openHelpMode(question ?? query);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 bg-surface-raised p-0 sm:max-w-md"
        onCloseAutoFocus={restoreFocus}
        data-focus-return={HELP_BUTTON_ID}
      >
        <SheetHeader className="flex-row items-center gap-3 border-b px-4 py-3 pr-12">
          <SheetTitle>Help</SheetTitle>
          <Link to="/help" onClick={close} className="text-sm text-primary underline">
            Help Center
          </Link>
          <SheetDescription className="sr-only">
            Search help articles, see what's new and ask AI about Runvey.
          </SheetDescription>
        </SheetHeader>
        <div className="border-b p-3">
          <label htmlFor={searchId} className="sr-only">
            Search help
          </label>
          <Input
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search help articles"
            autoComplete="off"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {query.trim() ? (
            <HelpHits query={query} index={index.data} onPick={close} onAsk={ask} />
          ) : (
            <SheetHome onPick={close} />
          )}
        </div>
        <div className="grid gap-2 border-t p-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => ask()}
              className="flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"
            >
              <Sparkles className="size-4" aria-hidden="true" />
              Ask AI
            </button>
            <button
              type="button"
              onClick={() => {
                close();
                onShowShortcuts();
              }}
              className="flex h-9 items-center gap-2 rounded-md border px-3 text-sm hover:bg-surface-hover"
            >
              Keyboard shortcuts <Kbd>?</Kbd>
            </button>
          </div>
          <p className="text-xs text-muted-text">
            Press <Kbd>?</Kbd> anywhere to open help. Ask AI answers only from these articles.
          </p>
        </div>
      </SheetContent>
    </Sheet>
  );
}
