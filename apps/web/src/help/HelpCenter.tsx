import type { HelpIndex } from '@runvey/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { ErrorState } from '@/components/ErrorState.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';
import { PageSkeleton } from '@/components/PageSkeleton.tsx';
import { Input } from '@/ui/input.tsx';
import { helpIndexQuery, TYPE_LABELS } from './api.ts';
import { HelpHits } from './HelpSheet.tsx';

const CARD =
  'grid gap-1 rounded-lg border bg-surface-raised p-4 text-sm hover:border-primary hover:bg-surface-hover';

function useIndex() {
  const index = useQuery(helpIndexQuery);
  const failed = (
    <ErrorState
      title="Couldn't load help"
      body="Check that the server is running, then try again."
      onRetry={() => void index.refetch()}
    />
  );
  return { index, failed };
}

const countOf = (index: HelpIndex, key: string) => {
  const n = index.articles.filter((a) => a.collection === key).length;
  return n === 1 ? '1 article' : `${n} articles`;
};

// /help: search and the collections.
export function HelpCenter() {
  const { index, failed } = useIndex();
  const [query, setQuery] = useState('');
  const searchId = useId();
  if (index.isPending) return <PageSkeleton />;
  if (index.isError) return failed;
  const collections = index.data.collections.filter((c) =>
    index.data.articles.some((a) => a.collection === c.key),
  );
  return (
    <>
      <PageHeader
        title="Help Center"
        description="How Runvey works, written for the version you're running."
      />
      <div className="mx-auto grid max-w-4xl gap-6 px-6 py-6">
        <div className="grid gap-2">
          <label htmlFor={searchId} className="text-sm font-medium">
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
        {query.trim() ? (
          <HelpHits query={query} index={index.data} />
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {collections.map((c) => (
                <Link key={c.key} to="/help/c/$key" params={{ key: c.key }} className={CARD}>
                  <span className="font-medium text-text">{c.title}</span>
                  <span className="text-muted-text">{countOf(index.data, c.key)}</span>
                </Link>
              ))}
            </div>
            {collections.length === 0 ? (
              <p className="text-sm text-muted-text">No help articles are installed.</p>
            ) : (
              <p className="text-sm text-muted-text">
                {`Kinds: ${index.data.types.map((t) => TYPE_LABELS[t]).join(' · ')}`}
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}

// /help/c/<key>: one collection's articles.
export function HelpCollectionPage({ collectionKey }: { collectionKey: string }) {
  const { index, failed } = useIndex();
  if (index.isPending) return <PageSkeleton />;
  if (index.isError) return failed;
  const collection = index.data.collections.find((c) => c.key === collectionKey);
  if (!collection) return <HelpNotFound what="collection" />;
  const articles = index.data.articles.filter((a) => a.collection === collectionKey);
  return (
    <>
      <PageHeader title={collection.title} />
      <div className="mx-auto grid max-w-4xl gap-4 px-6 py-6">
        <p className="text-sm text-muted-text">
          <Link to="/help" className="text-primary underline">
            Help Center
          </Link>
          {` / ${collection.title}`}
        </p>
        <ul className="grid gap-2">
          {articles.map((a) => (
            <li key={a.id}>
              <Link to="/help/$articleId" params={{ articleId: a.id }} className={CARD}>
                <span className="font-medium text-text">{a.title}</span>
                <span className="text-muted-text">{a.summary}</span>
                <span className="text-xs text-muted-text">{TYPE_LABELS[a.type]}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

export function HelpNotFound({ what = 'article' }: { what?: 'article' | 'collection' }) {
  return (
    <section className="mx-auto grid max-w-md justify-items-center gap-3 px-6 py-16 text-center">
      <h1 className="text-lg font-semibold">{`This ${what} doesn't exist`}</h1>
      <p className="text-sm text-muted-text">
        It may have moved. Search the Help Center, or go back to its home.
      </p>
      <Link to="/help" className="text-sm font-medium text-primary underline">
        Help Center
      </Link>
    </section>
  );
}
