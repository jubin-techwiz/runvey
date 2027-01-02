import { createFileRoute, redirect } from '@tanstack/react-router';

// An old or shared link to Ask AI: Ask AI lives in the ✦ panel, so this goes to the Help Center.
export const Route = createFileRoute('/help/ask')({
  beforeLoad: () => {
    throw redirect({ to: '/help' });
  },
});
