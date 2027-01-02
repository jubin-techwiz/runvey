import type { HttpMethod } from '@runvey/contracts';
import { type ReactNode, useId, useState } from 'react';
import { FormField } from '@/components/FormField.tsx';
import { CopyAsCode } from '@/tools/snippets/CopyAsCode.tsx';
import { snippetFromDraft } from '@/tools/snippets/from-draft.ts';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/ui/alert-dialog.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { FormBodyEditor } from './FormBodyEditor.tsx';
import { PairRows } from './PairRows.tsx';
import { PathParams } from './PathParams.tsx';
import { type BodyMode, METHODS, pathParamNames, type RequestDraft } from './request-draft.ts';

const count = (n: number) => (n > 0 ? ` ${n}` : '');

// Method, URL, then path parameters, query, headers and body. Used by Try, the test case editor
// and the API step of a workflow. `action` sits beside the URL (Try's Send).
export function RequestEditor({
  value,
  onChange,
  urlError,
  action,
  baseUrl,
}: {
  value: RequestDraft;
  onChange: (next: RequestDraft) => void;
  urlError?: string | null;
  action?: ReactNode;
  // Joined to a relative URL for "Copy as code"; {{variables}} stay as written.
  baseUrl?: string | null | undefined;
}) {
  const set = (patch: Partial<RequestDraft>) => onChange({ ...value, ...patch });
  const paths = pathParamNames(value.url).length;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start gap-2">
        <div className="w-32">
          <FormField label="Method">
            <NativeSelect
              value={value.method}
              onChange={(e) => set({ method: e.currentTarget.value as HttpMethod })}
            >
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </div>
        <div className="min-w-60 flex-1">
          <FormField label="URL" error={urlError ?? undefined}>
            <Input
              className="font-mono"
              autoComplete="off"
              spellCheck={false}
              value={value.url}
              onChange={(e) => set({ url: e.currentTarget.value })}
            />
          </FormField>
        </div>
        {action}
        <CopyAsCode className="mt-6" request={() => snippetFromDraft(value, baseUrl)} />
      </div>
      <Tabs defaultValue="path">
        <TabsList aria-label="Request">
          <TabsTrigger value="path">Path{count(paths)}</TabsTrigger>
          <TabsTrigger value="query">Query{count(value.query.length)}</TabsTrigger>
          <TabsTrigger value="headers">Headers{count(value.headers.length)}</TabsTrigger>
          <TabsTrigger value="body">Body</TabsTrigger>
        </TabsList>
        <TabsContent value="path" className="pt-3">
          <PathParams
            url={value.url}
            values={value.pathParams}
            onChange={(pathParams) => set({ pathParams })}
          />
        </TabsContent>
        <TabsContent value="query" className="pt-3">
          <PairRows
            label="Query parameter"
            rows={value.query}
            onChange={(query) => set({ query })}
          />
        </TabsContent>
        <TabsContent value="headers" className="grid gap-2 pt-3">
          <PairRows label="Header" rows={value.headers} onChange={(headers) => set({ headers })} />
          <p className="text-xs text-muted-text">
            The environment's default headers are added on the server. Headers here win.
          </p>
        </TabsContent>
        <TabsContent value="body" className="pt-3">
          <BodyEditor value={value} onChange={onChange} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

const MODES: { mode: BodyMode; label: string; help: string }[] = [
  { mode: 'none', label: 'None', help: 'No body is sent.' },
  {
    mode: 'text',
    label: 'Text',
    help: 'Sent as written. Add a Content-Type header if the API needs one.',
  },
  {
    mode: 'form',
    label: 'Form',
    help: 'Fields and files, sent as multipart/form-data.',
  },
];

// The body: none, text, or form fields and files. Leaving a text body for a form asks first,
// because the text is removed.
function BodyEditor({
  value,
  onChange,
}: {
  value: RequestDraft;
  onChange: (next: RequestDraft) => void;
}) {
  const [asking, setAsking] = useState(false);
  const group = useId();
  const choose = (mode: BodyMode) => {
    if (mode === 'form' && value.bodyMode === 'text' && value.body.trim()) setAsking(true);
    else onChange({ ...value, bodyMode: mode });
  };
  const sendsNoBody = value.method === 'GET' || value.method === 'HEAD';
  return (
    <div className="grid gap-3">
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <legend className="sr-only">Body type</legend>
        <span aria-hidden="true" className="text-sm font-medium">
          Body
        </span>
        <div className="flex overflow-hidden rounded-md border border-border">
          {MODES.map(({ mode, label }) => (
            <label
              key={mode}
              className="flex cursor-pointer items-center gap-1.5 border-border border-l px-3 py-1 text-sm first:border-l-0 has-checked:bg-surface-raised has-checked:font-medium has-disabled:cursor-not-allowed has-focus-visible:outline-2 has-focus-visible:outline-focus"
            >
              <input
                type="radio"
                name={group}
                className="accent-primary"
                checked={value.bodyMode === mode}
                onChange={() => choose(mode)}
              />
              {label}
            </label>
          ))}
        </div>
        <span className="text-xs text-muted-text">
          {MODES.find((m) => m.mode === value.bodyMode)?.help}
        </span>
      </fieldset>
      {sendsNoBody && value.bodyMode !== 'none' ? (
        <p className="text-sm text-warning">{value.method} requests send no body.</p>
      ) : null}
      {value.bodyMode === 'text' ? (
        <FormField label="Text body">
          <Textarea
            rows={8}
            className="font-mono text-xs"
            spellCheck={false}
            value={value.body}
            onChange={(e) => onChange({ ...value, body: e.currentTarget.value })}
          />
        </FormField>
      ) : null}
      {value.bodyMode === 'form' ? (
        <FormBodyEditor value={value.form} onChange={(form) => onChange({ ...value, form })} />
      ) : null}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogTitle>Switch to form fields? The text body will be removed.</AlertDialogTitle>
          <AlertDialogDescription>
            A request sends either a text body or form fields and files, not both.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep the text body</AlertDialogCancel>
            <Button
              onClick={() => {
                setAsking(false);
                onChange({ ...value, bodyMode: 'form', body: '' });
              }}
            >
              Switch to form
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
