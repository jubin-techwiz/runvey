import {
  HelpArticle,
  type HelpArticleType,
  HelpIndex,
  HelpSearchResponse,
  WhatsNew,
} from '@runvey/contracts';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '@/api/client.ts';

// Help articles ship with the server, so they change only when it is upgraded: read once.
export const helpIndexQuery = queryOptions({
  queryKey: ['help', 'index'],
  queryFn: ({ signal }) => api('GET', '/help', { schema: HelpIndex, signal }),
  staleTime: Number.POSITIVE_INFINITY,
});

export const helpArticleQuery = (id: string) =>
  queryOptions({
    queryKey: ['help', 'article', id],
    queryFn: ({ signal }) =>
      api('GET', `/help/articles/${encodeURIComponent(id)}`, { schema: HelpArticle, signal }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });

export const whatsNewQuery = queryOptions({
  queryKey: ['help', 'whats-new'],
  queryFn: ({ signal }) => api('GET', '/help/whats-new', { schema: WhatsNew, signal }),
  staleTime: Number.POSITIVE_INFINITY,
});

const helpSearchQuery = (q: string) =>
  queryOptions({
    queryKey: ['help', 'search', q],
    queryFn: ({ signal }) =>
      api('GET', '/help/search', { schema: HelpSearchResponse, query: { q }, signal }),
    staleTime: Number.POSITIVE_INFINITY,
  });

// The value once it has stopped changing for `ms`.
export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

// Search as the person types, after a short pause; nothing for an empty box.
export function useHelpSearch(query: string, ms = 200) {
  const q = useDebounced(query.trim(), ms);
  const result = useQuery({ ...helpSearchQuery(q), enabled: q.length > 0 });
  return { q, ...result };
}

export const TYPE_LABELS: Record<HelpArticleType, string> = {
  tutorial: 'Tutorial',
  'how-to': 'How-to',
  concept: 'Concept',
  troubleshooting: 'Troubleshooting',
  reference: 'Reference',
};

// "2 Jan 2027" from an ISO date, as the changelog writes it.
export function formatReleaseDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
