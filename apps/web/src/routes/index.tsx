import { createFileRoute } from '@tanstack/react-router';
import { getCurrentWorkspace } from '@/api/client.ts';
import { homeQuery } from '@/api/queries.ts';
import { browserTz, HomePage } from '@/home/HomePage.tsx';

export const Route = createFileRoute('/')({
  loader: ({ context }) =>
    context.queryClient.prefetchQuery(homeQuery(getCurrentWorkspace(), browserTz())),
  component: HomePage,
});
