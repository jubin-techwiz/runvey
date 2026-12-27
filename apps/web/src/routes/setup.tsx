import { createFileRoute } from '@tanstack/react-router';
import { publicPage } from '@/auth/require-session.ts';

export const Route = createFileRoute('/setup')({
  beforeLoad: ({ context }) => publicPage('setup', { context, search: {} }),
  component: SetupPage,
});

// Replaced by the first-run form (Task 13).
function SetupPage() {
  return <h1>Set up Runvey</h1>;
}
