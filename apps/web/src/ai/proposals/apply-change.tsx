import {
  type AiChange,
  type Assertion,
  MAX_FALLBACKS,
  TestCase,
  Workflow,
} from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { api, isApiError } from '@/api/client.ts';
import { testQuery, useCurrentWorkspaceId, workflowVersionsQuery } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { ChangedElsewhereDialog } from '@/workflows/ChangedElsewhereDialog.tsx';

export type Editable = Workflow | TestCase;
export type EditTarget = { kind: 'workflow' | 'test-case'; id: string };

const MAX_ASSERTIONS = 50;
const isWorkflow = (doc: Editable): doc is Workflow => 'steps' in doc;

function withAssertion(list: Assertion[], assertion: Assertion, at: number | undefined) {
  if (at !== undefined && at < list.length) return list.map((a, i) => (i === at ? assertion : a));
  return list.length < MAX_ASSERTIONS ? [...list, assertion] : null;
}

// The test with one AI change made, or null when the change no longer fits it (the step is gone,
// or isn't the kind the change is for). Pure: the caller saves the result.
export function applyChange(change: AiChange, doc: Editable): Editable | null {
  if (!isWorkflow(doc)) {
    if (change.kind !== 'assertion' || change.stepId !== null) return null;
    const assertions = withAssertion(doc.assertions, change.assertion, change.replaceIndex);
    return assertions ? { ...doc, assertions } : null;
  }
  const at = doc.steps.findIndex((s) => s.id === change.stepId);
  const step = doc.steps[at];
  if (!step) return null;
  let next: Workflow['steps'][number] | null = null;
  if (change.kind === 'assertion') {
    if (step.type !== 'api') return null;
    const assertions = withAssertion(step.assertions, change.assertion, change.replaceIndex);
    next = assertions ? { ...step, assertions } : null;
  } else if (step.type === 'browser') {
    const actions = step.browser.actions;
    if (change.kind === 'selector') {
      const action = actions[change.actionIndex];
      if (!action || !('selector' in action)) return null;
      const old = action.selector;
      const rest = (action.fallbackSelectors ?? []).filter(
        (f) => f !== change.selector && f !== old,
      );
      const moved = {
        ...action,
        selector: change.selector,
        fallbackSelectors: [old, ...rest].slice(0, MAX_FALLBACKS),
      };
      next = {
        ...step,
        browser: {
          ...step.browser,
          actions: actions.map((a, i) => (i === change.actionIndex ? moved : a)),
        },
      };
    } else if (change.actionIndex === undefined) {
      next = {
        ...step,
        browser: {
          ...step.browser,
          settings: { ...step.browser.settings, timeoutMs: Math.max(1000, change.timeoutMs) },
        },
      };
    } else {
      const index = change.actionIndex;
      if (!actions[index]) return null;
      next = {
        ...step,
        browser: {
          ...step.browser,
          actions: actions.map((a, i) => (i === index ? { ...a, timeoutMs: change.timeoutMs } : a)),
        },
      } as Workflow['steps'][number];
    }
  }
  if (!next) return null;
  const changed = next;
  return { ...doc, steps: doc.steps.map((s, i) => (i === at ? changed : s)) };
}

const NO_LONGER_FITS =
  'This suggestion no longer fits the test: the step it changes was edited or removed. Ask again for a new one.';
const TEST_CHANGED =
  'This test was changed elsewhere since it was loaded. It now shows the newest version; apply the fix again to use it there.';

// Saves an AI change to a test with the version it was loaded at (`base`). Someone else's save in
// between answers 412: a workflow opens the changed-elsewhere dialog, a test case reloads.
export function useApplyChange(target: EditTarget | null) {
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{
    latest: Workflow;
    base: Workflow;
    change: AiChange;
    resolve: (saved: Editable | null) => void;
  } | null>(null);

  const path = target
    ? `/${target.kind === 'workflow' ? 'workflows' : 'test-cases'}/${encodeURIComponent(target.id)}`
    : '';
  const schema = target?.kind === 'workflow' ? Workflow : TestCase;

  const remember = (saved: Editable) => {
    if (!target) return;
    queryClient.setQueryData(testQuery(workspaceId, target.kind, target.id).queryKey, saved);
    void queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });
    if (target.kind === 'workflow')
      void queryClient.invalidateQueries({
        queryKey: workflowVersionsQuery(workspaceId, target.id).queryKey,
      });
  };

  const save = async (doc: Editable, expectedUpdatedAt: string | null): Promise<Editable> => {
    const body = isWorkflow(doc) ? { steps: doc.steps } : { assertions: doc.assertions };
    const saved = await api('PATCH', path, {
      schema,
      body: expectedUpdatedAt ? { ...body, expectedUpdatedAt } : body,
      workspaceId,
    });
    remember(saved);
    return saved;
  };

  // The test as it is now, for a proposal to be applied to.
  const load = () =>
    target
      ? queryClient.fetchQuery({ ...testQuery(workspaceId, target.kind, target.id), staleTime: 0 })
      : Promise.resolve(null);

  const apply = async (change: AiChange, base: Editable): Promise<Editable | null> => {
    if (!target) return null;
    setFailure(null);
    const next = applyChange(change, base);
    if (!next) {
      setFailure(NO_LONGER_FITS);
      return null;
    }
    setBusy(true);
    try {
      return await save(next, base.updatedAt);
    } catch (err) {
      if (isApiError(err) && err.status === 412) {
        const latest = await api('GET', path, { schema, workspaceId }).catch(() => null);
        if (latest && isWorkflow(latest) && isWorkflow(base))
          return await new Promise((resolve) => setConflict({ latest, base, change, resolve }));
        if (latest) {
          remember(latest);
          setFailure(TEST_CHANGED);
          return null;
        }
      }
      setFailure(formErrorMessage(err));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const close = (saved: Editable | null) => {
    conflict?.resolve(saved);
    setConflict(null);
  };

  const dialog: ReactNode = conflict ? (
    <ChangedElsewhereDialog
      latest={conflict.latest}
      editingVersion={conflict.base.version}
      onCancel={() => close(null)}
      onReload={() => {
        // Their version is shown; the suggestion is applied again only on request.
        remember(conflict.latest);
        setFailure(TEST_CHANGED);
        close(null);
      }}
      onOverwrite={() => {
        const next = applyChange(conflict.change, conflict.base);
        if (!next) return close(null);
        setBusy(true);
        void save(next, null)
          .then((saved) => close(saved))
          .catch((err) => {
            setFailure(formErrorMessage(err));
            close(null);
          })
          .finally(() => setBusy(false));
      }}
    />
  ) : null;

  return { apply, load, busy, failure, dialog };
}
