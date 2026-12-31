import type { ApiSummary, RunStep } from '@runvey/contracts';
import { Trash2 } from 'lucide-react';
import { FormField } from '@/components/FormField.tsx';
import { AssertionsEditor } from '@/requests/AssertionsEditor.tsx';
import { RequestEditor } from '@/requests/RequestEditor.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { BrowserStepEditor } from './browser/BrowserStepEditor.tsx';
import { ExtractsEditor } from './ExtractsEditor.tsx';
import { PollOptions } from './PollOptions.tsx';
import type { StepDraft } from './step-draft.ts';
import { TransformEditor } from './TransformEditor.tsx';

const count = (n: number) => (n > 0 ? ` ${n}` : '');

// Edits the selected step. The workflow picker never offers the workflow being edited, so a
// workflow cannot run itself from here (the server also stops longer loops at run time).
export function StepInspector({
  step,
  index,
  onChange,
  onRemove,
  workflows,
  findWorkflow,
  onFindWorkflow,
  endpoints,
  lastRun,
  readOnly,
}: {
  step: StepDraft;
  index: number;
  onChange: (step: StepDraft) => void;
  onRemove: () => void;
  workflows: { id: string; name: string }[];
  findWorkflow: string;
  onFindWorkflow: (find: string) => void;
  endpoints: ApiSummary[];
  lastRun: RunStep | null;
  readOnly: boolean;
}) {
  const title = `Step ${index + 1} · ${step.name}`;
  return (
    <section
      aria-label={title}
      className="@container grid min-w-0 grid-cols-1 content-start gap-4 rounded-lg border border-border p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="truncate text-sm font-semibold">{title}</h2>
        {!readOnly ? (
          <Button variant="ghost" size="sm" onClick={onRemove}>
            <Trash2 aria-hidden="true" />
            Remove step
          </Button>
        ) : null}
      </div>
      <fieldset disabled={readOnly} className="grid min-w-0 grid-cols-1 gap-4">
        <FormField label="Step name">
          <Input
            value={step.name}
            onChange={(e) => onChange({ ...step, name: e.currentTarget.value })}
          />
        </FormField>

        {step.type === 'api' ? (
          <>
            <FormField label="Endpoint" hint="Fills in the request; you can still change it.">
              <NativeSelect
                value={step.apiId ?? ''}
                onChange={(e) => {
                  const id = e.currentTarget.value;
                  const picked = endpoints.find((a) => a.id === id);
                  onChange({
                    ...step,
                    apiId: id || null,
                    ...(picked
                      ? { request: { ...step.request, method: picked.method, url: picked.path } }
                      : {}),
                  });
                }}
              >
                <option value="">None (a request of its own)</option>
                {endpoints.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.method} {a.path}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <RequestEditor
              value={step.request}
              onChange={(request) => onChange({ ...step, request })}
            />
            <Tabs defaultValue="assertions">
              <TabsList aria-label="Step checks">
                <TabsTrigger value="assertions">
                  Assertions{count(step.assertions.length)}
                </TabsTrigger>
                <TabsTrigger value="extracts">Extracts{count(step.extracts.length)}</TabsTrigger>
                <TabsTrigger value="poll">Poll{step.poll ? ' on' : ''}</TabsTrigger>
              </TabsList>
              <TabsContent value="assertions" className="pt-3">
                <AssertionsEditor
                  value={step.assertions}
                  onChange={(assertions) => onChange({ ...step, assertions })}
                />
              </TabsContent>
              <TabsContent value="extracts" className="pt-3">
                <ExtractsEditor
                  value={step.extracts}
                  onChange={(extracts) => onChange({ ...step, extracts })}
                  lastValues={lastRun?.extracted}
                />
              </TabsContent>
              <TabsContent value="poll" className="pt-3">
                <PollOptions value={step.poll} onChange={(poll) => onChange({ ...step, poll })} />
              </TabsContent>
            </Tabs>
          </>
        ) : null}

        {step.type === 'transform' ? (
          <>
            <TransformEditor
              value={step.transform}
              onChange={(transform) => onChange({ ...step, transform })}
            />
            {step.transform.op === 'jwt-decode' || step.transform.op === 'json-parse' ? (
              <div className="grid gap-2">
                <h3 className="text-xs font-medium text-muted-text">Extracts</h3>
                <ExtractsEditor
                  value={step.extracts}
                  onChange={(extracts) => onChange({ ...step, extracts })}
                  lastValues={lastRun?.extracted}
                />
              </div>
            ) : null}
          </>
        ) : null}

        {step.type === 'workflow' ? (
          <div className="grid gap-2">
            <Input
              type="search"
              aria-label="Find a workflow"
              placeholder="Find a workflow"
              value={findWorkflow}
              onChange={(e) => onFindWorkflow(e.currentTarget.value)}
            />
            <FormField
              label="Workflow"
              hint="It runs with a copy of this workflow's variables; what it extracts comes back."
            >
              <NativeSelect
                value={step.workflowId}
                onChange={(e) => onChange({ ...step, workflowId: e.currentTarget.value })}
              >
                <option value="">Choose a workflow</option>
                {workflows.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          </div>
        ) : null}

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={step.continueOnFailure}
            onChange={(e) => onChange({ ...step, continueOnFailure: e.currentTarget.checked })}
          />
          Continue if this step fails
        </label>
      </fieldset>

      {/* Outside the disabled fieldset, so viewers can still open actions and tabs to read. */}
      {step.type === 'browser' ? (
        <BrowserStepEditor
          value={step.browser}
          onChange={(browser) => onChange({ ...step, browser })}
          lastValues={lastRun?.extracted}
          readOnly={readOnly}
        />
      ) : null}
    </section>
  );
}
