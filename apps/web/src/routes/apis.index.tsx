import { createFileRoute } from '@tanstack/react-router';
import { getCurrentWorkspace } from '@/api/client.ts';
import { sourcesQuery } from '@/api/queries.ts';
import { ApisList } from '@/apis/ApisList.tsx';

export const Route = createFileRoute('/apis/')({
  loader: ({ context }) => context.queryClient.prefetchQuery(sourcesQuery(getCurrentWorkspace())),
  component: () => <ApisList />,
});
