import { useQuery } from '@tanstack/react-query';
import { ListChecks, Play, X } from 'lucide-react';
import { apiQuery, useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { ComingSoonAction } from '@/components/ComingSoonAction.tsx';
import { FormAlert } from '@/components/FormField.tsx';
import { CopyAsCode } from '@/tools/snippets/CopyAsCode.tsx';
import { snippetFromDraft } from '@/tools/snippets/from-draft.ts';
import { Button } from '@/ui/button.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { endpointDraft } from './endpoint-draft.ts';
import { MethodBadge } from './MethodBadge.tsx';

const typeOf = (schema: unknown) =>
  schema && typeof schema === 'object' && 'type' in schema && typeof schema.type === 'string'
    ? schema.type
    : null;

// The selected endpoint, beside the table: what it takes and what it answers.
export function EndpointInspector({
  id,
  label,
  onClose,
  onTry,
  onCreateTest,
  baseUrl,
}: {
  id: string;
  label: string;
  onClose: () => void;
  // Left out for viewers, who cannot send requests.
  onTry?: (() => void) | undefined;
  // Left out for viewers, who cannot create tests.
  onCreateTest?: (() => void) | undefined;
  // Joined to the path for "Copy as code".
  baseUrl?: string | null | undefined;
}) {
  const workspaceId = useCurrentWorkspaceId();
  const endpoint = useQuery(apiQuery(workspaceId, id));
  const e = endpoint.data;

  return (
    <aside
      aria-label={`Endpoint ${label}`}
      className="grid w-full content-start gap-4 rounded-lg border border-border bg-surface p-4 lg:sticky lg:top-4 lg:w-96 lg:shrink-0"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {e ? (
            <>
              <p className="flex items-center gap-2">
                <MethodBadge method={e.method} />
                <span className="break-all font-mono text-sm text-text">{e.path}</span>
              </p>
              {e.summary ? (
                <h2 className="mt-2 text-base font-semibold text-text">{e.summary}</h2>
              ) : null}
            </>
          ) : (
            <p className="font-mono text-sm text-text">{label}</p>
          )}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close endpoint" onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
      </div>
      {endpoint.isPending ? <Skeleton className="h-40 w-full" /> : null}
      {endpoint.isError ? <FormAlert message={formErrorMessage(endpoint.error)} /> : null}
      {e ? (
        <>
          {e.description ? <p className="text-sm text-muted-text">{e.description}</p> : null}
          {e.operationId ? (
            <p className="text-xs text-muted-text">
              Operation <code className="font-mono text-text">{e.operationId}</code>
            </p>
          ) : null}
          {e.parameters.length > 0 ? (
            <section aria-labelledby="inspector-params" className="grid gap-1.5">
              <h3 id="inspector-params" className="text-xs font-semibold text-muted-text">
                Parameters
              </h3>
              <ul className="grid gap-1 text-sm">
                {e.parameters.map((p) => (
                  <li key={`${p.in}:${p.name}`} className="flex flex-wrap items-baseline gap-x-2">
                    <code className="font-mono text-text">{p.name}</code>
                    <span className="text-xs text-muted-text">
                      {p.in}
                      {typeOf(p.schema) ? ` · ${typeOf(p.schema)}` : ''}
                    </span>
                    {p.required ? (
                      <span className="text-xs font-medium text-warning">required</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {e.requestBody ? (
            <section aria-labelledby="inspector-body" className="grid gap-1.5">
              <h3 id="inspector-body" className="text-xs font-semibold text-muted-text">
                Request body
              </h3>
              <p className="text-sm text-text">
                <code className="font-mono">{e.requestBody.contentType}</code>
                {e.requestBody.required ? (
                  <span className="ml-2 text-xs text-warning">required</span>
                ) : null}
              </p>
            </section>
          ) : null}
          {e.responses.length > 0 ? (
            <section aria-labelledby="inspector-responses" className="grid gap-1.5">
              <h3 id="inspector-responses" className="text-xs font-semibold text-muted-text">
                Responses
              </h3>
              <ul className="grid gap-1 text-sm">
                {e.responses.map((r) => (
                  <li key={r.status} className="flex gap-2">
                    <code className="w-10 shrink-0 font-mono text-text">{r.status}</code>
                    <span className="text-muted-text">{r.description}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <div className="flex flex-wrap gap-2 border-t border-border pt-3">
            {onTry ? (
              <Button onClick={onTry}>
                <Play aria-hidden="true" />
                Try this endpoint
              </Button>
            ) : null}
            {onCreateTest ? (
              <Button variant="outline" onClick={onCreateTest}>
                <ListChecks aria-hidden="true" />
                Create test
              </Button>
            ) : null}
            <CopyAsCode request={() => snippetFromDraft(endpointDraft(e), baseUrl)} />
            <ComingSoonAction label="Generate tests" />
          </div>
        </>
      ) : null}
    </aside>
  );
}
