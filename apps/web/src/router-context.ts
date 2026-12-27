import type { QueryClient } from '@tanstack/react-query';

// The session is read through the query client (sessionQuery), so route guards always see the
// current answer instead of a snapshot taken when the router was created.
export type RouterContext = { queryClient: QueryClient };
