import { AI_ERROR_MESSAGES, type AiStatus } from '@runvey/contracts';
import { Link } from '@tanstack/react-router';
import { useCurrentWorkspace, useSignedInUser } from '@/api/queries.ts';
import { canManageWorkspace, isInstanceAdmin } from '@/settings/permissions.ts';

const TITLES: Record<Exclude<AiStatus['reason'], 'ok'>, string> = {
  not_configured: "AI isn't set up",
  disabled: 'AI is off',
  quota: 'AI allowance used',
};
const MESSAGES = {
  not_configured: AI_ERROR_MESSAGES.ai_not_configured,
  disabled: AI_ERROR_MESSAGES.ai_disabled,
  quota: AI_ERROR_MESSAGES.ai_quota,
} as const;

// Why AI can't be used here, with a way to fix it for those who can (spec M4b §5.4: buttons
// never silently disappear; clicking one explains).
export function AiUnavailable({ status }: { status: Pick<AiStatus, 'reason'> }) {
  const admin = isInstanceAdmin(useSignedInUser());
  const manager = canManageWorkspace(useCurrentWorkspace());
  if (status.reason === 'ok') return null;
  // Instance admins set providers and caps; workspace owners and admins turn AI back on.
  const canFix = status.reason === 'disabled' ? manager : admin;
  return (
    <div className="grid gap-2 rounded-lg border border-border bg-surface p-4 text-sm">
      <p className="font-semibold text-text">{TITLES[status.reason]}</p>
      <p className="text-muted-text">{MESSAGES[status.reason]}</p>
      {canFix ? (
        <Link to="/settings/ai" className="w-fit font-medium text-primary underline">
          Go to Settings → AI
        </Link>
      ) : null}
    </div>
  );
}
