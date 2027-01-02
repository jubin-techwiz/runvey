import type { Run, RunStep } from '@runvey/contracts';
import { Link } from '@tanstack/react-router';
import { ResponseViewer } from '@/apis/ResponseViewer.tsx';
import { formatBytes, formatDuration } from '@/lib/format.ts';
import { useOpenTool } from '@/tools/tool-dialog-state.tsx';
import { Button } from '@/ui/button.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { AssertionTable } from './AssertionTable.tsx';
import { BrowserStepDetail } from './browser/BrowserStepDetail.tsx';
import { RunStatus } from './status.tsx';

function Headers({ headers }: { headers: Record<string, string> }) {
  const rows = Object.entries(headers);
  if (rows.length === 0) return <p className="text-sm text-muted-text">No headers.</p>;
  return (
    <dl className="grid gap-1 text-sm sm:grid-cols-[14rem_1fr]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="font-mono text-muted-text">{k}</dt>
          <dd className="break-all font-mono">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

const contentTypeOf = (headers: Record<string, string>) =>
  Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1];

// One step of a run: why it passed or failed, and exactly what was sent and received.
export function StepDetail({
  step,
  label,
  browser,
}: {
  step: RunStep;
  label: string;
  // What a browser step's detail needs: its run, and where in the run the step sits.
  browser?: {
    run: Run;
    nested: { parentStepId: string | null; parentIndex: number } | null;
    workspaceId: string | null;
    canWrite: boolean;
    onRunAgain?: () => void;
  };
}) {
  const openTool = useOpenTool();
  const failed = step.assertions.filter((a) => !a.passed).length;
  const res = step.response;
  const contentType = res ? contentTypeOf(res.headers) : undefined;
  const extracted = Object.entries(step.extracted);
  const log = [
    ...(step.error ? [{ tone: 'text-warning', text: step.error }] : []),
    ...step.warnings.map((w) => ({ tone: 'text-warning', text: w })),
  ];
  return (
    <section aria-label={label} className="grid min-w-0 content-start gap-3">
      <div className="grid gap-1">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <RunStatus
            status={step.disabled ? 'off' : step.reused ? 'reused' : step.status}
            iconOnly
          />
          {label}
        </h2>
        {step.request ? (
          <p className="break-all font-mono text-xs text-muted-text">
            {step.request.method} {step.request.url}
            {res ? ` → ${res.status} ${res.statusText}` : ''} · {formatDuration(step.durationMs)}
          </p>
        ) : null}
        {step.error ? <p className="text-sm text-warning">{step.error}</p> : null}
        {step.reused ? (
          <p className="text-sm">
            Reused from{' '}
            <Link
              to="/runs/$runId"
              params={{ runId: step.reused.runId }}
              className="underline-offset-2 hover:underline"
            >
              run #{step.reused.runNumber}
            </Link>
            . This step wasn't sent again; its extracted values came from that run.
          </p>
        ) : null}
      </div>
      {step.type === 'browser' && step.browser && browser ? (
        <BrowserStepDetail step={step} result={step.browser} {...browser} />
      ) : (
        <Tabs defaultValue="assertions">
          <TabsList aria-label="Step details">
            <TabsTrigger value="assertions">
              Assertions{failed > 0 ? ` · ${failed} failed` : ''}
            </TabsTrigger>
            <TabsTrigger value="request">Request</TabsTrigger>
            <TabsTrigger value="response">Response</TabsTrigger>
            <TabsTrigger value="extracted">
              Extracted{extracted.length ? ` ${extracted.length}` : ''}
            </TabsTrigger>
            <TabsTrigger value="log">Log</TabsTrigger>
          </TabsList>
          <TabsContent value="assertions" className="pt-3">
            <AssertionTable assertions={step.assertions} />
          </TabsContent>
          <TabsContent value="request" className="grid gap-3 pt-3">
            {step.request ? (
              <>
                <p className="break-all font-mono text-sm">
                  {step.request.method} {step.request.url}
                </p>
                <Headers headers={step.request.headers} />
                {step.request.form ? (
                  <FormSent form={step.request.form} />
                ) : step.request.body ? (
                  <ResponseViewer
                    body={step.request.body}
                    {...(contentTypeOf(step.request.headers)
                      ? { contentType: contentTypeOf(step.request.headers) as string }
                      : {})}
                  />
                ) : null}
              </>
            ) : (
              <p className="text-sm text-muted-text">This step sent no request.</p>
            )}
          </TabsContent>
          <TabsContent value="response" className="grid gap-3 pt-3">
            {res ? (
              <>
                <p className="flex flex-wrap gap-x-3 text-sm">
                  <span className="font-mono font-semibold">
                    {`${res.status} ${res.statusText}`.trim()}
                  </span>
                  <span className="text-muted-text">
                    {formatBytes(res.sizeBytes)}
                    {contentType ? ` · ${contentType}` : ''} · {formatDuration(res.durationMs)}
                  </span>
                </p>
                {res.truncated ? (
                  <p className="text-sm text-warning">Stored body cut at 1 MB</p>
                ) : null}
                <Headers headers={res.headers} />
                {res.bodyEncoding === 'base64' ? (
                  <p className="text-sm text-muted-text">
                    This response is binary, so it isn't shown.
                  </p>
                ) : res.body === '' ? (
                  <p className="text-sm text-muted-text">The response has no body.</p>
                ) : (
                  <>
                    <div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          openTool('diff-studio', {
                            left: res.body,
                            leftLabel: `${label} · response`,
                          })
                        }
                      >
                        Compare…
                      </Button>
                    </div>
                    <ResponseViewer body={res.body} {...(contentType ? { contentType } : {})} />
                  </>
                )}
              </>
            ) : (
              <p className="text-sm text-muted-text">No response was received.</p>
            )}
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
          <TabsContent value="log" className="grid gap-2 pt-3 text-sm">
            {log.length === 0 && !step.poll ? (
              <p className="text-muted-text">Nothing logged.</p>
            ) : null}
            {log.map((l, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: log lines have no id
              <p key={i} className={l.tone}>
                {l.text}
              </p>
            ))}
            {step.poll ? (
              <div className="grid gap-1">
                <p>
                  Polled {step.poll.attempts} times:{' '}
                  {
                    {
                      met: 'the conditions passed',
                      timeout: 'gave up when time ran out',
                      failWhen: 'a stop condition matched',
                      stopped: 'the run was stopped',
                    }[step.poll.outcome]
                  }
                  .
                </p>
                <ol className="grid gap-0.5 font-mono text-xs text-muted-text">
                  {step.poll.log.map((a) => (
                    <li key={a.attempt}>
                      Attempt {a.attempt} · {a.status ?? 'no answer'} ·{' '}
                      {formatDuration(a.elapsedMs)}
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </TabsContent>
        </Tabs>
      )}
    </section>
  );
}

// A multipart request as it was sent: field values and the files by name, type and size. The
// file bytes are never kept with a run.
function FormSent({ form }: { form: NonNullable<NonNullable<RunStep['request']>['form']> }) {
  const cell = 'px-3 py-1.5';
  return (
    <section aria-label="Form sent" className="grid gap-2">
      <p className="text-xs text-muted-text">Sent as multipart/form-data.</p>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table aria-label="Form parts" className="w-full text-left text-sm">
          <thead className="bg-surface text-xs text-muted-text">
            <tr>
              <th scope="col" className={`${cell} font-medium`}>
                Name
              </th>
              <th scope="col" className={`${cell} font-medium`}>
                Value
              </th>
              <th scope="col" className={`${cell} font-medium`}>
                Size
              </th>
            </tr>
          </thead>
          <tbody className="font-mono text-xs">
            {form.fields.map((f, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a form may repeat a field name
              <tr key={`f${i}`} className="border-t border-border">
                <td className={cell}>{f.name}</td>
                <td className={`${cell} break-all`}>{f.value}</td>
                <td className={cell} />
              </tr>
            ))}
            {form.files.map((f, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a form may repeat a field name
              <tr key={`file${i}`} className="border-t border-border">
                <td className={cell}>{f.field}</td>
                <td className={`${cell} break-all`}>
                  <span>{f.filename}</span>{' '}
                  <span className="text-muted-text">· {f.contentType}</span>
                </td>
                <td className={cell}>{formatBytes(f.sizeBytes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
