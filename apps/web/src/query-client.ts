import { QueryClient } from '@tanstack/react-query';
import { isApiError } from './api/client.ts';

// A 4xx is an answer, not a hiccup: retrying it only delays the error (or a sign-in redirect).
const retryOnce = (failures: number, error: unknown) =>
  failures < 1 && !(isApiError(error) && error.status >= 400 && error.status < 500);

// A short stale window: a self-hosted API on the same origin is either up or it is not, and
// repeated retries only delay the error state.
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, retry: retryOnce, refetchOnWindowFocus: false },
      mutations: { retry: 0 },
    },
  });
}
