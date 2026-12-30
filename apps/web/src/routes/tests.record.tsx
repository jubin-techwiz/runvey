import { createFileRoute } from '@tanstack/react-router';
import { RecorderPage } from '@/recorder/RecorderPage.tsx';

// Record in browser: a flow captured from Runvey's own browser through the live view.
export const Route = createFileRoute('/tests/record')({
  component: RecorderPage,
});
