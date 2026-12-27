import type { ApiDefinition, Environment, HttpMethod, TryRequest } from '@runvey/contracts';
import { TryResponse } from '@runvey/contracts';
import { Plus, Send, Trash2, TriangleAlert } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { api, isApiError } from '@/api/client.ts';
import { useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { formatBytes, formatDuration } from '@/lib/format.ts';
import { cn } from '@/lib/utils.ts';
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
import { Input } from '@/ui/input.tsx';
import { Kbd } from '@/ui/kbd.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { ResponseViewer } from './ResponseViewer.tsx';

const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
type Pair = { name: string; value: string };

const exampleBody = (e: ApiDefinition | null) => {
  const example = e?.requestBody?.example;
  if (example === undefined || example === null) return '';
  return typeof example === 'string' ? example : JSON.stringify(example, null, 2);
};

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

const toRecord = (rows: Pair[]) =>
  Object.fromEntries(rows.filter((r) => r.name.trim()).map((r) => [r.name.trim(), r.value]));

// Sends one request through the server (with the selected environment's variables, headers and
// credentials) and shows the answer. Nothing is saved until tests arrive.
export function TryPanel({
  endpoint,
  environment,
}: {
  endpoint: ApiDefinition | null;
  environment: Environment | null;
}) {
  const workspaceId = useCurrentWorkspaceId();
  const [method, setMethod] = useState<HttpMethod>(endpoint?.method ?? 'GET');
  const [url, setUrl] = useState(endpoint?.path ?? '');
  const [query, setQuery] = useState<Pair[]>(
    (endpoint?.parameters ?? [])
      .filter((p) => p.in === 'query' && p.required)
      .map((p) => ({ name: p.name, value: '' })),
  );
  const [headers, setHeaders] = useState<Pair[]>([]);
  const [body, setBody] = useState(exampleBody(endpoint));
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [result, setResult] = useState<TryResponse | null>(null);

  async function send(confirmProduction: boolean) {
    setFailure(null);
    setSending(true);
    const request: TryRequest = {
      ...(endpoint ? { apiId: endpoint.id } : {}),
      method,
      url: url.trim(),
      // Path parameter inputs come with the shared request editor (M2 task 13).
      pathParams: {},
      headers: toRecord(headers),
      query: toRecord(query),
      ...(body && method !== 'GET' && method !== 'HEAD' ? { body } : {}),
      environmentId: environment?.id ?? null,
      ...(confirmProduction ? { confirmProduction: true } : {}),
    };
    try {
      setResult(await api('POST', '/try', { body: request, schema: TryResponse, workspaceId }));
    } catch (err) {
      // The environment became protected since this page loaded: ask, as for any production send.
      if (isApiError(err) && err.code === 'CONFLICT' && !confirmProduction) setConfirming(true);
      else setFailure(formErrorMessage(err));
    } finally {
      setSending(false);
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    // The shortcut bypasses the disabled Send button: one request at a time.
    if (sending) return;
    if (!url.trim()) return setUrlError('Enter a URL or a path.');
    setUrlError(null);
    if (environment?.protected) setConfirming(true);
    else void send(false);
  };

  const contentType = result
    ? Object.entries(result.headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1]
    : undefined;
  const ok = result ? result.status < 400 : false;

  return (
    <div className="grid gap-5">
      <form
        noValidate
        onSubmit={onSubmit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onSubmit(e);
        }}
        className="grid gap-4"
      >
        <p className="text-sm text-muted-text">
          {environment ? (
            <>
              Sends with <strong className="font-semibold text-text">{environment.name}</strong>
              {environment.baseUrl ? (
                <>
                  : paths start at{' '}
                  <code className="font-mono text-text">{environment.baseUrl}</code>
                </>
              ) : null}
              . Its credentials go only to its own hosts.
            </>
          ) : (
            'No environment selected: enter a full URL, or pick an environment in the top bar.'
          )}
        </p>
        <div className="flex flex-wrap items-start gap-2">
          <div className="w-32">
            <FormField label="Method">
              <NativeSelect
                value={method}
                onChange={(e) => setMethod(e.currentTarget.value as HttpMethod)}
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
                value={url}
                onChange={(e) => setUrl(e.currentTarget.value)}
              />
            </FormField>
          </div>
          <Button type="submit" className="mt-6" disabled={sending}>
            <Send aria-hidden="true" />
            {sending ? 'Sending…' : 'Send'}
            <Kbd className="ml-1 hidden sm:inline-flex" aria-hidden="true">
              ⌘↵
            </Kbd>
          </Button>
        </div>
        <Tabs defaultValue="params">
          <TabsList aria-label="Request">
            <TabsTrigger value="params">Params {query.length > 0 ? query.length : ''}</TabsTrigger>
            <TabsTrigger value="headers">
              Headers {headers.length > 0 ? headers.length : ''}
            </TabsTrigger>
            <TabsTrigger value="body">Body</TabsTrigger>
          </TabsList>
          <TabsContent value="params" className="pt-3">
            <PairRows label="Query parameter" rows={query} onChange={setQuery} />
          </TabsContent>
          <TabsContent value="headers" className="grid gap-2 pt-3">
            <PairRows label="Header" rows={headers} onChange={setHeaders} />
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
                value={body}
                onChange={(e) => setBody(e.currentTarget.value)}
              />
            </FormField>
          </TabsContent>
        </Tabs>
      </form>

      <FormAlert message={failure} />

      {result ? (
        <section aria-labelledby="try-response" className="grid gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <h2 id="try-response" className="text-sm font-semibold text-text">
              Response
            </h2>
            <span
              className={cn('font-mono text-sm font-semibold', ok ? 'text-success' : 'text-danger')}
            >
              {`${result.status} ${result.statusText}`.trim()}
            </span>
            <span className="text-sm text-muted-text">{formatDuration(result.durationMs)}</span>
            <span className="text-sm text-muted-text">{formatBytes(result.sizeBytes)}</span>
            <span className="min-w-0 truncate font-mono text-xs text-muted-text">
              {result.request.method} {result.request.url}
            </span>
          </div>
          {result.truncated ? (
            <p className="flex items-center gap-2 text-sm text-warning">
              <TriangleAlert className="size-4" aria-hidden="true" />
              {`Response truncated at ${formatBytes(result.sizeBytes)}`}
            </p>
          ) : null}
          {result.warnings
            .filter((w) => !result.truncated || !w.startsWith('The response was cut'))
            .map((w) => (
              <p key={w} className="text-sm text-warning">
                {w}
              </p>
            ))}
          <Tabs defaultValue="body">
            <TabsList aria-label="Response">
              <TabsTrigger value="body">Body</TabsTrigger>
              <TabsTrigger value="headers">
                Headers {Object.keys(result.headers).length}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="body" className="pt-3">
              {result.bodyEncoding === 'base64' ? (
                <p className="text-sm text-muted-text">
                  This response is binary ({formatBytes(result.sizeBytes)}), so it isn't shown.
                </p>
              ) : result.body === '' ? (
                <p className="text-sm text-muted-text">The response has no body.</p>
              ) : (
                <ResponseViewer body={result.body} {...(contentType ? { contentType } : {})} />
              )}
            </TabsContent>
            <TabsContent value="headers" className="pt-3">
              <dl className="grid gap-1 text-sm sm:grid-cols-[14rem_1fr]">
                {Object.entries(result.headers).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="font-mono text-muted-text">{k}</dt>
                    <dd className="break-all font-mono text-text">{v}</dd>
                  </div>
                ))}
              </dl>
            </TabsContent>
          </Tabs>
        </section>
      ) : null}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogTitle>Send to production?</AlertDialogTitle>
          <AlertDialogDescription>
            This is a production environment. Confirm to send the request.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void send(true)}>
              Send to production
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
