import { createFileRoute } from '@tanstack/react-router';
import { helpIndexQuery } from '@/help/api.ts';
import { HelpCollectionPage } from '@/help/HelpCenter.tsx';

export const Route = createFileRoute('/help/c/$key')({
  loader: ({ context }) => context.queryClient.prefetchQuery(helpIndexQuery),
  component: CollectionRoute,
});

function CollectionRoute() {
  const { key } = Route.useParams();
  return <HelpCollectionPage collectionKey={key} />;
}
