import { createFileRoute } from '@tanstack/react-router';
import { getCurrentWorkspace } from '@/api/client.ts';
import { sourcesQuery } from '@/api/queries.ts';
import { ApisList } from '@/apis/ApisList.tsx';

// A link straight to the import dialog (from the command palette or docs).
export const Route = createFileRoute('/apis/import')({
  loader: ({ context }) => context.queryClient.prefetchQuery(sourcesQuery(getCurrentWorkspace())),
  component: () => <ApisList importOpen />,
});
