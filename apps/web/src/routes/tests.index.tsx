import { createFileRoute } from '@tanstack/react-router';
import { ListChecks, Plus } from 'lucide-react';
import { ComingSoonAction } from '@/components/ComingSoonAction.tsx';
import { EmptyState } from '@/components/EmptyState.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';

export const Route = createFileRoute('/tests/')({ component: TestsPage });

function TestsPage() {
  return (
    <>
      <PageHeader title="Tests" actions={<ComingSoonAction label="New test" icon={Plus} />} />
      <EmptyState
        icon={ListChecks}
        title="No tests yet"
        body="Create a test from an API, record one in the browser, or describe it to AI."
      />
    </>
  );
}
