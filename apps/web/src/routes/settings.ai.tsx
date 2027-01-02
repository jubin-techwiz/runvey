import { createFileRoute } from '@tanstack/react-router';
import { Info } from 'lucide-react';
import { useCurrentWorkspace, useSignedInUser } from '@/api/queries.ts';
import { LearnMore } from '@/help/LearnMore.tsx';
import { ProvidersSection } from '@/settings/ai/ProvidersSection.tsx';
import { WorkspaceAiSection } from '@/settings/ai/WorkspaceAiSection.tsx';
import { canManageWorkspace, isInstanceAdmin } from '@/settings/permissions.ts';
import { SettingsPage } from '@/settings/SettingsPage.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';

export const Route = createFileRoute('/settings/ai')({ component: AiSettingsPage });

// Fixed copy (spec M4b §5.5): where prompts go.
export const AI_DATA_NOTICE =
  'Prompts are sent to the provider you choose. Runvey removes secrets first, but request and response content from your tests is included.';

function AiSettingsPage() {
  const user = useSignedInUser();
  const workspace = useCurrentWorkspace();
  const admin = isInstanceAdmin(user);
  const manager = canManageWorkspace(workspace);
  return (
    <SettingsPage title="AI" description="AI help in runs, tests and the ✦ panel.">
      <p className="flex items-start gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm text-text">
        <Info className="mt-0.5 size-4 shrink-0 text-muted-text" aria-hidden="true" />
        <span>
          {AI_DATA_NOTICE} <LearnMore topic="aiData" about="what AI is sent" />
        </span>
      </p>
      {admin ? <ProvidersSection /> : null}
      {!workspace ? (
        <Skeleton className="h-40 w-full" />
      ) : manager ? (
        <WorkspaceAiSection key={workspace.id} workspace={workspace} instanceAdmin={admin} />
      ) : admin ? null : (
        <p className="text-sm text-muted-text">
          Only owners and admins of {workspace.name} can change its AI settings.
        </p>
      )}
    </SettingsPage>
  );
}
