import { CreatedTests, MAX_API_PAGE } from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { api } from '@/api/client.ts';
import { apisQuery, useCurrentWorkspaceId, useSources } from '@/api/queries.ts';
import { MethodBadge } from '@/apis/MethodBadge.tsx';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { Button } from '@/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/ui/dialog.tsx';
import { Input } from '@/ui/input.tsx';
import { Label } from '@/ui/label.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';
import { plural } from './kind.ts';

// The server creates at most this many at once (CreateTestsFromApisRequest).
export const MAX_FROM_API = 100;

// Pick endpoints of one API; each becomes a test case that checks for status 200.
export function FromApiDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const workspaceId = useCurrentWorkspaceId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const sources = useSources();
  const [sourceId, setSourceId] = useState('');
  const [filter, setFilter] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const firstSource = sources.data?.sources[0]?.id ?? '';
  const source = sourceId || firstSource;
  const endpoints = useQuery({
    ...apisQuery(workspaceId, { sourceId: source, limit: MAX_API_PAGE }),
    enabled: open && source !== '',
  });

  useEffect(() => {
    if (!open) {
      setPicked([]);
      setFilter('');
      setFailure(null);
    }
  }, [open]);

  const needle = filter.trim().toLowerCase();
  const shown = (endpoints.data?.apis ?? []).filter(
    (e) => !needle || `${e.method} ${e.path} ${e.summary ?? ''}`.toLowerCase().includes(needle),
  );
  const full = picked.length >= MAX_FROM_API;

  const toggle = (id: string, on: boolean) =>
    setPicked((now) => (on ? [...now, id] : now.filter((x) => x !== id)));

  const create = async () => {
    setBusy(true);
    setFailure(null);
    try {
      const { tests } = await api('POST', '/tests/from-apis', {
        schema: CreatedTests,
        body: { apiIds: picked },
        workspaceId,
      });
      toast(`Created ${plural(tests.length, 'test')}`);
      void queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });
      onOpenChange(false);
      const first = tests[0];
      if (first)
        await navigate({
          to: '/tests/$testId',
          params: { testId: first.id },
          search: { kind: first.kind },
        });
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const noSources = sources.isSuccess && sources.data.sources.length === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Create tests from an API</DialogTitle>
          <DialogDescription>
            Each endpoint becomes a test case that checks for status 200. Example values fill its
            path and query parameters.
          </DialogDescription>
        </DialogHeader>
        {noSources ? (
          <p className="text-sm text-muted-text">Import an API first; its endpoints appear here.</p>
        ) : (
          <div className="grid gap-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="grid gap-1">
                <Label htmlFor="from-api-source">API</Label>
                <NativeSelect
                  id="from-api-source"
                  className="w-56"
                  value={source}
                  onChange={(e) => {
                    setSourceId(e.currentTarget.value);
                    setPicked([]);
                  }}
                >
                  {(sources.data?.sources ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <Input
                type="search"
                aria-label="Filter endpoints"
                placeholder="Filter endpoints"
                className="w-64"
                value={filter}
                onChange={(e) => setFilter(e.currentTarget.value)}
              />
            </div>
            <div className="max-h-80 overflow-y-auto rounded-md border border-border">
              {endpoints.isPending && source ? (
                <Skeleton className="m-3 h-32" />
              ) : endpoints.isError ? (
                <p className="p-3 text-sm text-danger">{formErrorMessage(endpoints.error)}</p>
              ) : shown.length === 0 ? (
                <p className="p-3 text-sm text-muted-text">No endpoints match.</p>
              ) : (
                <ul aria-label="Endpoints">
                  {shown.map((e) => {
                    const checked = picked.includes(e.id);
                    const id = `from-api-${e.id}`;
                    return (
                      <li
                        key={e.id}
                        className="flex items-center gap-3 border-b border-border px-3 py-2 last:border-0 hover:bg-surface-hover/50"
                      >
                        <input
                          id={id}
                          type="checkbox"
                          className="size-4 accent-primary"
                          aria-label={`${e.method} ${e.path}`}
                          checked={checked}
                          disabled={!checked && full}
                          onChange={(ev) => toggle(e.id, ev.currentTarget.checked)}
                        />
                        <label htmlFor={id} className="flex min-w-0 flex-1 items-center gap-2">
                          <MethodBadge method={e.method} />
                          <span className="truncate font-mono text-sm">{e.path}</span>
                          {e.summary ? (
                            <span className="ml-auto truncate text-xs text-muted-text">
                              {e.summary}
                            </span>
                          ) : null}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
        <FormAlert message={failure} />
        <DialogFooter className="items-center sm:justify-between">
          <p className="text-sm text-muted-text" aria-live="polite">
            {picked.length} selected · up to {MAX_FROM_API}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button disabled={picked.length === 0 || busy} onClick={() => void create()}>
              {picked.length === 0 ? 'Create tests' : `Create ${plural(picked.length, 'test')}`}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
