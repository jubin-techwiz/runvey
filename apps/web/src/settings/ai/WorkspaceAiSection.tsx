import {
  AI_ERROR_MESSAGES,
  type AiFeature,
  type AiUsageSummary,
  type Workspace,
  WorkspaceAiSettings,
} from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { api } from '@/api/client.ts';
import { aiSettingsQuery, aiStatusQuery, aiUsageQuery } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { ErrorState } from '@/components/ErrorState.tsx';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { cn } from '@/lib/utils.ts';
import { SettingsCard } from '@/settings/SettingsPage.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';

export const FEATURE_LABELS: Record<AiFeature, string> = {
  'explain-failure': 'Explain this failure',
  chat: 'Chat',
  'fix-selector': 'Fix with AI',
  'improve-recording': 'Improve recording',
  'review-workflow': 'Review workflow',
  'generate-tests': 'Generate tests',
  'suggest-assertions': 'Suggest assertions',
  'provider-test': 'Test message',
  'help-ask': 'Ask AI (help)',
  'content-rewrite': 'Content Rewriter',
};

const CAP_MAX = 2_000_000_000;
const CAP_RULE =
  "Leave empty for no cap. AI stops for the workspace until next month when it's reached.";
const n = (v: number) => v.toLocaleString();
const usedPercent = (u: AiUsageSummary, cap: number) =>
  Math.round(((u.total.inputTokens + u.total.outputTokens) / cap) * 100);
const monthName = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, 1)).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

// The workspace's AI (owners and admins): the on/off switch, this month's usage, and the cap.
export function WorkspaceAiSection({
  workspace,
  instanceAdmin,
}: {
  workspace: Workspace;
  instanceAdmin: boolean;
}) {
  const status = useQuery(aiStatusQuery(workspace.id));
  const settings = useQuery(aiSettingsQuery(workspace.id));
  const usage = useQuery(aiUsageQuery(workspace.id));

  let body: ReactNode;
  if (status.isPending || settings.isPending || usage.isPending)
    body = <Skeleton className="h-40 w-full" />;
  else if (status.isError || settings.isError || usage.isError)
    body = (
      <ErrorState
        title="Couldn't load AI for this workspace"
        body={formErrorMessage(status.error ?? settings.error ?? usage.error)}
        onRetry={() => {
          void status.refetch();
          void settings.refetch();
          void usage.refetch();
        }}
      />
    );
  else if (status.data.reason === 'not_configured')
    body = <p className="text-sm text-muted-text">{AI_ERROR_MESSAGES.ai_not_configured}</p>;
  else
    body = (
      <div className="grid gap-6">
        <AiSwitch
          workspace={workspace}
          enabled={settings.data.enabled}
          provider={status.data.provider}
        />
        {status.data.reason === 'quota' ? (
          <p className="text-sm text-text">{AI_ERROR_MESSAGES.ai_quota}</p>
        ) : null}
        <UsageTable usage={usage.data} />
        {instanceAdmin ? (
          <CapForm key={String(usage.data.cap)} workspace={workspace} usage={usage.data} />
        ) : usage.data.cap !== null ? (
          <p className="text-sm text-muted-text">
            Monthly cap: {n(usage.data.cap)} tokens, {usedPercent(usage.data, usage.data.cap)}%
            used. An instance admin sets the cap.
          </p>
        ) : null}
      </div>
    );

  return <SettingsCard title={workspace.name}>{body}</SettingsCard>;
}

function AiSwitch({
  workspace,
  enabled,
  provider,
}: {
  workspace: Workspace;
  enabled: boolean;
  provider: { label: string; model: string } | undefined;
}) {
  const queryClient = useQueryClient();
  const labelId = useId();
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    setBusy(true);
    try {
      const saved = await api('PATCH', '/ai/settings', {
        body: { enabled: !enabled },
        schema: WorkspaceAiSettings,
        workspaceId: workspace.id,
      });
      queryClient.setQueryData(aiSettingsQuery(workspace.id).queryKey, saved);
      await queryClient.invalidateQueries({ queryKey: aiStatusQuery(workspace.id).queryKey });
      toast(saved.enabled ? 'AI turned on for this workspace' : 'AI turned off for this workspace');
    } catch (err) {
      toast(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-start gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-labelledby={labelId}
        disabled={busy}
        onClick={() => void toggle()}
        className={cn(
          'relative mt-0.5 h-6 w-10 shrink-0 rounded-full border border-border transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50',
          enabled ? 'bg-primary' : 'bg-surface',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'absolute top-0.5 size-4.5 rounded-full bg-background transition-[left]',
            enabled ? 'left-5' : 'left-0.5',
          )}
        />
      </button>
      <div className="min-w-60 flex-1">
        <p id={labelId} className="text-sm font-semibold text-text">
          Use AI in this workspace
        </p>
        <p className="text-sm text-muted-text">
          {enabled
            ? `Uses ${provider ? `${provider.label} · ${provider.model}` : 'the default provider'}, the instance's default. Members see AI buttons and the ✦ panel.`
            : "Off. Members don't see AI buttons or the ✦ panel."}
        </p>
      </div>
    </div>
  );
}

function UsageTable({ usage }: { usage: AiUsageSummary }) {
  const headingId = useId();
  const rows = usage.byFeature.filter((r) => r.feature !== 'provider-test');
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-baseline gap-3">
        <h3 id={headingId} className="flex-1 text-sm font-semibold text-text">
          Usage in {monthName(usage.month)}
        </h3>
        <span className="text-xs text-muted-text">Tokens sent and received by this workspace</span>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-text">No AI calls this month yet.</p>
      ) : (
        <section
          aria-label="Usage this month, scrolls sideways"
          // A keyboard can scroll it sideways on a narrow screen (WCAG 2.1.1).
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must take focus
          tabIndex={0}
          className="overflow-x-auto rounded-lg border border-border outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <table aria-labelledby={headingId} className="w-full min-w-[32rem] text-left text-sm">
            <thead className="bg-surface text-xs text-muted-text">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Feature
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Calls
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Tokens in
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Tokens out
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {rows.map((r) => (
                <tr key={r.feature} className="border-t border-border">
                  <th scope="row" className="px-4 py-2 font-normal text-text">
                    {FEATURE_LABELS[r.feature]}
                  </th>
                  <td className="px-4 py-2 text-right">{n(r.calls)}</td>
                  <td className="px-4 py-2 text-right">{n(r.inputTokens)}</td>
                  <td className="px-4 py-2 text-right">{n(r.outputTokens)}</td>
                </tr>
              ))}
              <tr className="border-t border-border font-semibold">
                <th scope="row" className="px-4 py-2 text-text">
                  Total
                </th>
                <td className="px-4 py-2 text-right">{n(usage.total.calls)}</td>
                <td className="px-4 py-2 text-right">{n(usage.total.inputTokens)}</td>
                <td className="px-4 py-2 text-right">{n(usage.total.outputTokens)}</td>
              </tr>
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

// The monthly token cap, set by an instance admin; empty means none.
function CapForm({ workspace, usage }: { workspace: Workspace; usage: AiUsageSummary }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(usage.cap === null ? '' : String(usage.cap));
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hint =
    usage.cap === null ? CAP_RULE : `${usedPercent(usage, usage.cap)}% used. ${CAP_RULE}`;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const raw = value.replace(/[,\s_]/g, '');
    const cap = raw === '' ? null : Number(raw);
    if (cap !== null && (!Number.isInteger(cap) || cap < 1 || cap > CAP_MAX)) {
      setError(`Enter a whole number of tokens up to ${n(CAP_MAX)}, or leave it empty.`);
      return;
    }
    setError(undefined);
    setFailure(null);
    setBusy(true);
    try {
      await api('PATCH', `/instance/ai/workspaces/${encodeURIComponent(workspace.id)}`, {
        body: { monthlyTokenCap: cap },
        schema: WorkspaceAiSettings,
        workspaceId: null,
      });
      await queryClient.invalidateQueries({ queryKey: ['ai'] });
      toast(cap === null ? 'Cap removed' : 'Cap saved');
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form noValidate onSubmit={(e) => void save(e)} className="grid max-w-sm gap-2">
      <FormAlert message={failure} />
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <FormField label={`Monthly token cap for ${workspace.name}`} hint={hint} error={error}>
            <Input
              inputMode="numeric"
              autoComplete="off"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </FormField>
        </div>
      </div>
      <div>
        <Button type="submit" variant="outline" disabled={busy}>
          Save cap
        </Button>
      </div>
    </form>
  );
}
