import { createFileRoute } from '@tanstack/react-router';
import { publicPage } from '@/auth/require-session.ts';

type LoginSearch = { next?: string | undefined };

export const Route = createFileRoute('/login')({
  validateSearch: (search: Record<string, unknown>): LoginSearch =>
    typeof search.next === 'string' ? { next: search.next } : {},
  beforeLoad: ({ context, search }) => publicPage('login', { context, search }),
  component: LoginPage,
});

// Replaced by the sign-in form (Task 13).
function LoginPage() {
  return <h1>Sign in to Runvey</h1>;
}
