import { type ApiSource, OkResponse } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Braces, Ellipsis, Upload } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { api } from '@/api/client.ts';
import { sourcesQuery, useCurrentWorkspace, useSources } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorState } from '@/components/ErrorState.tsx';
import { FormAlert } from '@/components/FormField.tsx';
import { PageHeader } from '@/components/PageHeader.tsx';
import { toast } from '@/components/Toaster.tsx';
import { formatDateTime } from '@/settings/format.ts';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/ui/dropdown-menu.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { ImportDialog } from './ImportDialog.tsx';

export const importedMessage = (n: number) => `Imported ${n} ${n === 1 ? 'endpoint' : 'endpoints'}`;

const whereFrom = (s: ApiSource) =>
  s.location ?? (s.origin === 'paste' ? 'Pasted definition' : 'Uploaded file');

// The APIs page: the imported definitions, with search and Import API.
export function ApisList({ importOpen = false }: { importOpen?: boolean }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const workspace = useCurrentWorkspace();
  const sources = useSources();
  const [importing, setImporting] = useState(false);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [deleting, setDeleting] = useState<ApiSource | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const canWrite = workspace?.role !== 'viewer';
  const dialogOpen = importing || importOpen;

  // After an import the page moves to the new API; closing the dialog must not send it back to /apis.
  const imported = useRef(false);
  const setDialog = (open: boolean) => {
    setImporting(open);
    if (!open && importOpen && !imported.current) void navigate({ to: '/apis' });
  };

  const remove = async (source: ApiSource) => {
    setFailure(null);
    try {
      await api('DELETE', `/sources/${encodeURIComponent(source.id)}`, {
        schema: OkResponse,
        workspaceId: workspace?.id ?? null,
      });
      toast(`Deleted ${source.name}`);
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
    await queryClient.invalidateQueries({ queryKey: sourcesQuery(workspace?.id ?? null).queryKey });
    void queryClient.invalidateQueries({ queryKey: ['apis'] });
  };

  const importButton = canWrite ? (
    <Button onClick={() => setImporting(true)}>
      <Upload aria-hidden="true" />
      Import API
    </Button>
  ) : null;

  const all = sources.data?.sources ?? [];
  const needle = query.trim().toLowerCase();
  const shown = all.filter(
    (s) =>
      (!type || s.type === type) &&
      (!needle || `${s.name} ${s.location ?? ''}`.toLowerCase().includes(needle)),
  );

  let body: ReactNode;
  if (sources.isPending) body = <Skeleton className="mx-6 my-5 h-48" />;
  else if (sources.isError)
    body = (
      <ErrorState
        title="Couldn't load the APIs"
        body={formErrorMessage(sources.error)}
        onRetry={() => void sources.refetch()}
      />
    );
  else if (all.length === 0)
    body = (
      <EmptyState
        icon={Braces}
        title="No APIs yet"
        body="Import an OpenAPI or Postman definition to start testing its endpoints."
        action={importButton}
      />
    );
  else
    body = (
      <div className="grid gap-4 px-6 py-5">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            aria-label="Search APIs"
            placeholder="Search APIs"
            className="w-64"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
          <NativeSelect
            aria-label="Type"
            className="w-40"
            value={type}
            onChange={(e) => setType(e.currentTarget.value)}
          >
            <option value="">All types</option>
            <option value="openapi">OpenAPI</option>
            <option value="postman">Postman</option>
          </NativeSelect>
        </div>
        <FormAlert message={failure} />
        {shown.length === 0 ? (
          <p className="text-sm text-muted-text">No APIs match "{query.trim()}".</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table aria-label="APIs" className="w-full text-left text-sm">
              <thead className="bg-surface text-xs text-muted-text">
                <tr className="border-b border-border">
                  <th scope="col" className="px-4 py-2 font-medium">
                    Name
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Type
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Endpoints
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Imported
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => (
                  <tr
                    key={s.id}
                    className="border-b border-border last:border-0 hover:bg-surface-hover/50"
                  >
                    <td className="max-w-md px-4 py-2.5">
                      <Link
                        to="/apis/$apiId"
                        params={{ apiId: s.id }}
                        className="font-medium text-text hover:underline"
                      >
                        {s.name}
                      </Link>
                      <div className="truncate font-mono text-xs text-muted-text">
                        {whereFrom(s)}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-muted-text">{s.specVersion}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-text">{s.apiCount}</td>
                    <td className="px-4 py-2.5 text-muted-text">{formatDateTime(s.importedAt)}</td>
                    <td className="px-4 py-2.5 text-right">
                      {canWrite ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            aria-label={`Actions for ${s.name}`}
                            className="inline-flex size-8 items-center justify-center rounded-md hover:bg-surface-hover"
                          >
                            <Ellipsis className="size-4" aria-hidden="true" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => setDeleting(s)}>
                              Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );

  return (
    <>
      <PageHeader
        title="APIs"
        description="The APIs you test. Import a definition to browse and try its endpoints."
        actions={importButton}
      />
      {body}
      <ImportDialog
        open={dialogOpen}
        onOpenChange={setDialog}
        onImported={(result) => {
          imported.current = true;
          toast(importedMessage(result.apiCount));
          for (const warning of result.warnings.slice(0, 1)) toast(warning);
          void queryClient.invalidateQueries({
            queryKey: sourcesQuery(workspace?.id ?? null).queryKey,
          });
          void navigate({ to: '/apis/$apiId', params: { apiId: result.sourceId } });
        }}
      />
      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Its {deleting?.apiCount} endpoints are removed from Runvey. The definition itself is not
            touched, and you can import it again.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleting) void remove(deleting);
              }}
            >
              Delete API
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
