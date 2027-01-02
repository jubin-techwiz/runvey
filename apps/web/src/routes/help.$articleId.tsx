import { createFileRoute } from '@tanstack/react-router';
import { helpArticleQuery, helpIndexQuery } from '@/help/api.ts';
import { HelpArticleView } from '@/help/HelpArticleView.tsx';

export const Route = createFileRoute('/help/$articleId')({
  loader: ({ context, params }) =>
    Promise.all([
      context.queryClient.prefetchQuery(helpArticleQuery(params.articleId)),
      context.queryClient.prefetchQuery(helpIndexQuery),
    ]),
  component: ArticleRoute,
});

function ArticleRoute() {
  const { articleId } = Route.useParams();
  return <HelpArticleView key={articleId} articleId={articleId} />;
}
