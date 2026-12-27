import { createFileRoute } from '@tanstack/react-router';
import { Braces, Upload } from 'lucide-react';
import { ComingSoonAction } from '@/components/ComingSoonAction.tsx';
import { EmptyState } from '@/components/EmptyState.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';

export const Route = createFileRoute('/apis/')({ component: ApisPage });

function ApisPage() {
  return (
    <>
      <PageHeader title="APIs" actions={<ComingSoonAction label="Import API" icon={Upload} />} />
      <EmptyState
        icon={Braces}
        title="No APIs yet"
        body="Import an OpenAPI or Postman definition to start testing its endpoints."
      />
    </>
  );
}
