import { QueryClient } from '@tanstack/react-query';

// One retry and a short stale window: a self-hosted API on the same origin is
// either up or it is not, and repeated retries only delay the error state.
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
      mutations: { retry: 0 },
    },
  });
}
