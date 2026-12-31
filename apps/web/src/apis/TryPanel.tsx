import type { ApiDefinition, Environment, TryRequest } from '@runvey/contracts';
import { TryResponse } from '@runvey/contracts';
import { Send, TriangleAlert } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { api } from '@/api/client.ts';
import { useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert } from '@/components/FormField.tsx';
import { formatBytes, formatDuration } from '@/lib/format.ts';
import { cn } from '@/lib/utils.ts';
import { RequestEditor } from '@/requests/RequestEditor.tsx';
import {
  displayUrl,
  EMPTY_FORM,
  type RequestDraft,
  specFromDraft,
} from '@/requests/request-draft.ts';
import { RunConfirmDialog } from '@/runs/RunConfirmDialog.tsx';
import { isProductionConfirm } from '@/runs/start-run.ts';
import { Button } from '@/ui/button.tsx';
import { Kbd } from '@/ui/kbd.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { ResponseViewer } from './ResponseViewer.tsx';

const exampleBody = (e: ApiDefinition | null) => {
  const example = e?.requestBody?.example;
  if (example === undefined || example === null) return '';
  return typeof example === 'string' ? example : JSON.stringify(example, null, 2);
};

const exampleText = (v: unknown) =>
  v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v);

// The endpoint's request, with its examples filled in.
const initialDraft = (e: ApiDefinition | null): RequestDraft => ({
  method: e?.method ?? 'GET',
  url: e?.path ?? '',
  pathParams: Object.fromEntries(
    (e?.parameters ?? [])
      .filter((p) => p.in === 'path')
      .map((p) => [p.name, exampleText(p.example)]),
  ),
  query: (e?.parameters ?? [])
    .filter((p) => p.in === 'query' && p.required)
    .map((p) => ({ name: p.name, value: exampleText(p.example) })),
  headers: [],
  bodyMode: exampleBody(e) ? 'text' : 'none',
  body: exampleBody(e),
  form: EMPTY_FORM,
});

// Sends one request through the server (with the selected environment's variables, headers and
// credentials) and shows the answer. Nothing is saved; a test case keeps a request.
export function TryPanel({
  endpoint,
  environment,
}: {
  endpoint: ApiDefinition | null;
  environment: Environment | null;
}) {
  const workspaceId = useCurrentWorkspaceId();
  const [draft, setDraft] = useState<RequestDraft>(() => initialDraft(endpoint));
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
      ...specFromDraft(draft),
      environmentId: environment?.id ?? null,
      ...(confirmProduction ? { confirmProduction: true } : {}),
    };
    try {
      setResult(await api('POST', '/try', { body: request, schema: TryResponse, workspaceId }));
    } catch (err) {
      // The environment became protected since this page loaded: ask, as for any production send.
      if (isProductionConfirm(err) && !confirmProduction) setConfirming(true);
      else setFailure(formErrorMessage(err));
    } finally {
      setSending(false);
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    // The shortcut bypasses the disabled Send button: one request at a time.
    if (sending) return;
    if (!draft.url.trim()) return setUrlError('Enter a URL or a path.');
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
        <RequestEditor
          value={draft}
          onChange={setDraft}
          urlError={urlError}
          action={
            <Button type="submit" className="mt-6" disabled={sending}>
              <Send aria-hidden="true" />
              {sending ? 'Sending…' : 'Send'}
              <Kbd className="ml-1 hidden sm:inline-flex" aria-hidden="true">
                ⌘↵
              </Kbd>
            </Button>
          }
        />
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

      <RunConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        environment={environment}
        method={draft.method}
        url={displayUrl(draft, environment?.baseUrl)}
        verb="Send"
        onConfirm={() => void send(true)}
      />
    </div>
  );
}
