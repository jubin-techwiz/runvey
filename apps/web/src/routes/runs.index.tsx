import { createFileRoute } from '@tanstack/react-router';
import { Play } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';

export const Route = createFileRoute('/runs/')({ component: RunsPage });

function RunsPage() {
  return (
    <>
      <PageHeader title="Runs" />
      <EmptyState
        icon={Play}
        title="No runs yet"
        body="Runs appear here when you run a test, a schedule fires or CI calls Runvey."
      />
    </>
  );
}
