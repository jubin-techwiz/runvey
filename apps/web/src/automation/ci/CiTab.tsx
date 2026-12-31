import { useCurrentWorkspace } from '@/api/queries.ts';
import { canManageWorkspace } from '@/settings/permissions.ts';
import { PipelineSnippet } from './PipelineSnippet.tsx';
import { TokenList } from './TokenList.tsx';

export function CiTab() {
  const workspace = useCurrentWorkspace();
  return (
    <div className="grid gap-8 px-6 py-5">
      <TokenList canManage={canManageWorkspace(workspace)} />
      <PipelineSnippet />
    </div>
  );
}
