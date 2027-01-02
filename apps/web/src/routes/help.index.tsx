import { createFileRoute } from '@tanstack/react-router';
import { helpIndexQuery } from '@/help/api.ts';
import { HelpCenter } from '@/help/HelpCenter.tsx';

export const Route = createFileRoute('/help/')({
  loader: ({ context }) => context.queryClient.prefetchQuery(helpIndexQuery),
  component: HelpCenter,
});
