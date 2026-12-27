import type { HttpMethod } from '@runvey/contracts';
import { Plus, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { FormField } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { PathParams } from './PathParams.tsx';
import { METHODS, type Pair, pathParamNames, type RequestDraft } from './request-draft.ts';

function PairRows({
  label,
  rows,
  onChange,
}: {
  label: 'Query parameter' | 'Header';
  rows: Pair[];
  onChange: (rows: Pair[]) => void;
}) {
  const set = (i: number, patch: Partial<Pair>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="grid gap-2">
      {rows.map((row, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity besides position
        <div key={i} className="flex gap-2">
          <Input
            aria-label={`${label} ${i + 1} name`}
            className="font-mono"
            value={row.name}
            onChange={(e) => set(i, { name: e.currentTarget.value })}
          />
          <Input
            aria-label={`${label} ${i + 1} value`}
            className="font-mono"
            value={row.value}
            onChange={(e) => set(i, { value: e.currentTarget.value })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove ${label.toLowerCase()} ${i + 1}`}
            onClick={() => onChange(rows.filter((_, j) => j !== i))}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...rows, { name: '', value: '' }])}
        >
          <Plus aria-hidden="true" />
          Add {label.toLowerCase()}
        </Button>
      </div>
    </div>
  );
}

const count = (n: number) => (n > 0 ? ` ${n}` : '');

// Method, URL, then path parameters, query, headers and body. Used by Try, the test case editor
// and the API step of a workflow. `action` sits beside the URL (Try's Send).
export function RequestEditor({
  value,
  onChange,
  urlError,
  action,
}: {
  value: RequestDraft;
  onChange: (next: RequestDraft) => void;
  urlError?: string | null;
  action?: ReactNode;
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
          <FormField label="Request body">
            <Textarea
              rows={8}
              className="font-mono text-xs"
              spellCheck={false}
              value={value.body}
              onChange={(e) => set({ body: e.currentTarget.value })}
            />
          </FormField>
        </TabsContent>
      </Tabs>
    </div>
  );
}
