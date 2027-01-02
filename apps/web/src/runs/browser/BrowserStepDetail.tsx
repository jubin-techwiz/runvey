import {
  type BrowserActionLog,
  type BrowserStepResult,
  MAX_FALLBACKS,
  type Run,
  type RunStep,
  Workflow,
} from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Network, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { FixSelectorResult } from '@/ai/proposals/FixSelectorResult.tsx';
import { api } from '@/api/client.ts';
import { testQuery } from '@/api/queries.ts';
import { ApiDraftDialog, type DraftSource } from '@/api-draft/ApiDraftDialog.tsx';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/ui/alert-dialog.tsx';
import { Button } from '@/ui/button.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { ActionsTable } from './ActionsTable.tsx';
import { ConsoleList } from './ConsoleList.tsx';
import { Filmstrip } from './Filmstrip.tsx';
import { NetworkTable } from './NetworkTable.tsx';

const count = (n: number) => (n > 0 ? ` ${n}` : '');

const STALE = 'This action has changed since the run. Open the workflow to edit its selectors.';

// The workflow with one action's fallback made its selector: the used fallback becomes the
// primary and the old primary goes first among the fallbacks. null when the action is no longer
// the one that ran.
export function promoted(
  workflow: Workflow,
  stepId: string | null,
  log: BrowserActionLog,
): Workflow['steps'] | null {
  const used = log.usedSelector;
  const at = workflow.steps.findIndex((s) => s.id === stepId);
  const step = workflow.steps[at];
  if (!used || !step || step.type !== 'browser') return null;
  const action = step.browser.actions[log.index];
  if (!action || !('selector' in action) || action.selector !== log.selector) return null;
  const old = action.selector;
  const rest = (action.fallbackSelectors ?? []).filter((f) => f !== used && f !== old);
  const next = {
    ...action,
    selector: used,
    fallbackSelectors: [old, ...rest].slice(0, MAX_FALLBACKS),
  };
  return workflow.steps.map((s, i) =>
    i === at && s.type === 'browser'
      ? {
          ...s,
          browser: {
            ...s.browser,
            actions: s.browser.actions.map((a, j) => (j === log.index ? next : a)),
          },
        }
      : s,
  );
}

// A browser step of a run: its actions (the failing one focused), screenshots, network calls,
// console and the values it saved.
export function BrowserStepDetail({
  step,
  result,
  run,
  nested,
  workspaceId,
  canWrite,
  onRunAgain,
}: {
  step: RunStep;
  result: BrowserStepResult;
  run: Run;
  // For a step of a nested workflow: the id of the step in the run's workflow that runs it.
  nested: { parentStepId: string | null; parentIndex: number } | null;
  workspaceId: string | null;
  canWrite: boolean;
  onRunAgain?: (() => void) | undefined;
}) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState('actions');
  const [openShot, setOpenShot] = useState<number | null>(null);
  const [asking, setAsking] = useState<BrowserActionLog | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [draftSource, setDraftSource] = useState<DraftSource | null>(null);
  const [fixing, setFixing] = useState<BrowserActionLog | null>(null);
  const extracted = Object.entries(step.extracted);
  const ownWorkflow = run.kind === 'workflow' && nested === null;

  // A nested step's own workflow, found through the step that runs it.
  const top = useQuery({
    ...testQuery(workspaceId, 'workflow', run.refId),
    enabled: nested !== null && run.kind === 'workflow',
  });
  const nestedId =
    nested && top.data
      ? (() => {
          const parent = top.data.steps.find((s) => s.id === nested.parentStepId);
          return parent?.type === 'workflow' ? parent.workflowId : null;
        })()
      : null;

  const promote = async (log: BrowserActionLog) => {
    setFailure(null);
    try {
      const path = `/workflows/${encodeURIComponent(run.refId)}`;
      const workflow = await api('GET', path, { schema: Workflow, workspaceId });
      const steps = promoted(workflow, step.stepId, log);
      if (!steps) {
        setFailure(STALE);
        return;
      }
      const next = await api('PATCH', path, {
        schema: Workflow,
        body: { steps, expectedUpdatedAt: workflow.updatedAt },
        workspaceId,
      });
      queryClient.setQueryData(testQuery(workspaceId, 'workflow', run.refId).queryKey, next);
      void queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });
      toast('Saved the selector. Run it again to check.');
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  };

  // The workflow a fix is saved to: the run's own, or the nested one this step belongs to.
  const fixWorkflowId =
    run.kind === 'workflow' && step.stepId !== null ? (ownWorkflow ? run.refId : nestedId) : null;
  const fixAction = (log: BrowserActionLog) =>
    canWrite && fixWorkflowId ? (
      <Button
        variant="outline"
        size="sm"
        className="h-6 px-2 text-xs"
        aria-expanded={fixing?.index === log.index}
        onClick={() => setFixing(log)}
      >
        <Sparkles aria-hidden="true" />
        Fix with AI
      </Button>
    ) : null;

  const fallbackAction = (log: BrowserActionLog) => {
    if (!canWrite || run.kind !== 'workflow') return null;
    if (ownWorkflow)
      return (
        <Button
          variant="outline"
          size="sm"
          className="h-6 px-2 text-xs"
          onClick={() => setAsking(log)}
        >
          Use this selector
        </Button>
      );
    return (
      <Link
        to="/tests/$testId"
        params={{ testId: nestedId ?? run.refId }}
        search={{ kind: 'workflow' }}
        className="text-xs font-medium hover:underline"
      >
        Open workflow
      </Link>
    );
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="break-all font-mono text-xs text-muted-text">
          Ended at {result.finalUrl || '—'}
        </p>
        {ownWorkflow && canWrite && result.network.length > 0 ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDraftSource({ kind: 'run', runId: run.id, stepIndex: step.index })}
          >
            <Network aria-hidden="true" />
            API workflow from this step
          </Button>
        ) : null}
      </div>
      <ApiDraftDialog
        source={draftSource}
        workspaceId={workspaceId}
        onOpenChange={(open) => (open ? null : setDraftSource(null))}
      />
      <FormAlert message={failure} />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Browser step result" className="flex-wrap">
          <TabsTrigger value="actions">Actions</TabsTrigger>
          <TabsTrigger value="screenshots">
            Screenshots{count(result.screenshots.length)}
          </TabsTrigger>
          <TabsTrigger value="network">Network{count(result.network.length)}</TabsTrigger>
          <TabsTrigger value="console">
            Console{count(result.console.length + step.warnings.length)}
          </TabsTrigger>
          <TabsTrigger value="extracted">Extracted{count(extracted.length)}</TabsTrigger>
        </TabsList>
        <TabsContent value="actions" className="grid gap-2 pt-3">
          <ActionsTable
            actions={result.actions}
            onShowScreenshot={(n) => {
              setTab('screenshots');
              setOpenShot(n);
            }}
            fallbackAction={fallbackAction}
            fixAction={fixAction}
          />
          {fixing && fixWorkflowId ? (
            <FixSelectorResult
              key={fixing.index}
              run={run}
              step={step}
              log={fixing}
              workflowId={fixWorkflowId}
              parentIndex={nested?.parentIndex}
              onRunAgain={onRunAgain}
              onClose={() => setFixing(null)}
            />
          ) : null}
          {ownWorkflow && canWrite && result.actions.some((a) => a.usedSelector) ? (
            <p className="text-xs text-muted-text">
              Use this selector makes the fallback the main selector in the workflow and keeps the
              old one as a fallback. It asks first.
            </p>
          ) : null}
        </TabsContent>
        <TabsContent value="screenshots" className="grid gap-2 pt-3">
          <Filmstrip
            runId={run.id}
            screenshots={result.screenshots}
            workspaceId={workspaceId}
            openN={openShot}
            onOpenN={setOpenShot}
          />
        </TabsContent>
        <TabsContent value="network" className="pt-3">
          <NetworkTable entries={result.network} dropped={result.networkDropped} />
        </TabsContent>
        <TabsContent value="console" className="pt-3">
          <ConsoleList entries={result.console} warnings={step.warnings} />
        </TabsContent>
        <TabsContent value="extracted" className="pt-3">
          {extracted.length === 0 ? (
            <p className="text-sm text-muted-text">This step saved no variables.</p>
          ) : (
            <dl className="grid gap-1 text-sm sm:grid-cols-[12rem_1fr]">
              {extracted.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="font-mono text-muted-text">{k}</dt>
                  <dd className="break-all font-mono">{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </TabsContent>
      </Tabs>

      <AlertDialog open={asking !== null} onOpenChange={(open) => (open ? null : setAsking(null))}>
        <AlertDialogContent>
          <AlertDialogTitle>Use this selector?</AlertDialogTitle>
          <AlertDialogDescription>
            {asking
              ? `Action ${asking.index + 1} of ${step.name} in ${run.refName} will use ${asking.usedSelector} first. ${asking.selector} becomes its first fallback.`
              : ''}
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (asking) void promote(asking);
                setAsking(null);
              }}
            >
              Use this selector
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
