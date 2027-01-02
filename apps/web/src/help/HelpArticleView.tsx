import type { HelpArticle } from '@runvey/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import { Sparkles } from 'lucide-react';
import { useEffect, useId } from 'react';
import { SafeMarkdown } from '@/ai/SafeMarkdown.tsx';
import { isApiError } from '@/api/client.ts';
import { useAiPanel } from '@/app-shell/ai-panel-state.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { PageSkeleton } from '@/components/PageSkeleton.tsx';
import { useDocumentTitle } from '@/lib/document-title.ts';
import { helpArticleQuery, helpIndexQuery, TYPE_LABELS } from './api.ts';
import { HelpNotFound } from './HelpCenter.tsx';

const WORDS_PER_MINUTE = 200;
const minutes = (markdown: string) =>
  Math.max(1, Math.round(markdown.split(/\s+/).filter(Boolean).length / WORDS_PER_MINUTE));

export function HelpArticleView({ articleId }: { articleId: string }) {
  const article = useQuery(helpArticleQuery(articleId));
  if (article.isPending) return <PageSkeleton />;
  if (article.isError) {
    if (isApiError(article.error) && article.error.status === 404) return <HelpNotFound />;
    return (
      <ErrorState
        title="Couldn't load this article"
        body="Check that the server is running, then try again."
        onRetry={() => void article.refetch()}
      />
    );
  }
  return <ArticleBody article={article.data} />;
}

function ArticleBody({ article }: { article: HelpArticle }) {
  useDocumentTitle(article.title);
  const index = useQuery(helpIndexQuery);
  const ai = useAiPanel();
  const { hash } = useLocation();
  const contentsId = useId();
  const relatedId = useId();
  const collection = index.data?.collections.find((c) => c.key === article.collection);
  // The section a link points at, once the article is on the page.
  useEffect(() => {
    if (!hash) return;
    document.getElementById(hash)?.scrollIntoView?.({ block: 'start' });
  }, [hash]);
  return (
    <div className="mx-auto grid max-w-5xl gap-8 px-6 py-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <article className="grid min-w-0 content-start gap-3">
        <p className="text-sm text-muted-text">
          <Link to="/help" className="text-primary underline">
            Help Center
          </Link>
          {collection ? (
            <>
              {' / '}
              <Link
                to="/help/c/$key"
                params={{ key: collection.key }}
                className="text-primary underline"
              >
                {collection.title}
              </Link>
            </>
          ) : null}
        </p>
        <h1 className="text-2xl font-semibold">{article.title}</h1>
        <p className="text-muted-text">{article.summary}</p>
        <p className="flex flex-wrap gap-2 text-xs text-muted-text">
          <span className="rounded-full border px-2">{TYPE_LABELS[article.type]}</span>
          {collection ? <span className="rounded-full border px-2">{collection.title}</span> : null}
          <span className="rounded-full border px-2">{`${minutes(article.markdown)} min read`}</span>
        </p>
        <SafeMarkdown text={article.markdown} anchors={article.sections.map((s) => s.anchor)} />
      </article>
      <aside className="grid content-start gap-6 text-sm lg:sticky lg:top-6">
        {article.sections.length ? (
          <nav aria-labelledby={contentsId} className="grid gap-1">
            <h2 id={contentsId} className="text-xs font-semibold uppercase text-muted-text">
              On this page
            </h2>
            {article.sections.map((s) => (
              <a key={s.anchor} href={`#${s.anchor}`} className="text-primary underline">
                {s.title}
              </a>
            ))}
          </nav>
        ) : null}
        {article.related.length ? (
          <section aria-labelledby={relatedId} className="grid gap-2">
            <h2 id={relatedId} className="text-xs font-semibold uppercase text-muted-text">
              Related
            </h2>
            {article.related.map((r) => (
              <Link
                key={r.id}
                to="/help/$articleId"
                params={{ articleId: r.id }}
                className="grid gap-0.5 rounded-md hover:bg-surface-hover"
              >
                <span className="font-medium text-primary underline">{r.title}</span>
                <span className="text-xs text-muted-text">{TYPE_LABELS[r.type]}</span>
              </Link>
            ))}
          </section>
        ) : null}
        {/* Help mode arrives with Task 9; until then this opens the assistant. */}
        <button
          type="button"
          onClick={() => ai.setOpen(true)}
          className="flex min-h-6 items-center gap-1 justify-self-start font-medium text-primary underline"
        >
          <Sparkles className="size-4" aria-hidden="true" />
          Ask AI about this
        </button>
      </aside>
    </div>
  );
}
