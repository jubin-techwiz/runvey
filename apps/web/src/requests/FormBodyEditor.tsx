import { type FormFile, RequestFile } from '@runvey/contracts';
import { Plus, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { api, isApiError } from '@/api/client.ts';
import { formatBytes } from '@/lib/format.ts';
import { Badge } from '@/ui/badge.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { PairRows } from './PairRows.tsx';
import type { FormDraft } from './request-draft.ts';

export const MAX_FILES = 10;

type Upload = { key: number; filename: string; abort: AbortController };
type Failure = { key: number; text: string };

const failureText = (filename: string, e: unknown) =>
  `${filename} wasn't added: ${isApiError(e) ? e.message : 'the upload failed. Try again.'}`;

// A multipart body: text fields, and files uploaded to Runvey first and referred to by id. Read-only
// when it sits in a disabled fieldset (a viewer), like the rest of the request editor.
export function FormBodyEditor({
  value,
  onChange,
}: {
  value: FormDraft;
  onChange: (next: FormDraft) => void;
}) {
  const fieldsId = useId();
  const filesId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [failures, setFailures] = useState<Failure[]>([]);
  const nextKey = useRef(0);

  // An upload finishes after later renders: it adds to the newest form, not the one it started on.
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  const change = (next: FormDraft) => {
    latest.current.value = next;
    latest.current.onChange(next);
  };

  const pending = useRef(uploads);
  pending.current = uploads;
  useEffect(
    () => () => {
      for (const u of pending.current) u.abort.abort();
    },
    [],
  );

  const fail = (text: string) => {
    const key = nextKey.current++;
    setFailures((f) => [...f, { key, text }]);
  };

  async function upload(file: File) {
    const upload = { key: nextKey.current++, filename: file.name, abort: new AbortController() };
    setUploads((u) => [...u, upload]);
    try {
      const saved = await api('POST', '/request-files', {
        schema: RequestFile,
        query: { filename: file.name },
        body: file,
        signal: upload.abort.signal,
      });
      const added: FormFile = {
        field: 'file',
        fileId: saved.id,
        filename: saved.filename,
        contentType: saved.contentType,
        sizeBytes: saved.sizeBytes,
      };
      change({ ...latest.current.value, files: [...latest.current.value.files, added] });
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') fail(failureText(file.name, e));
    } finally {
      setUploads((u) => u.filter((x) => x.key !== upload.key));
    }
  }

  function pick(list: FileList | null) {
    const picked = [...(list ?? [])];
    const room = MAX_FILES - value.files.length - uploads.length;
    for (const file of picked.slice(0, Math.max(room, 0))) void upload(file);
    for (const file of picked.slice(Math.max(room, 0)))
      fail(`${file.name} wasn't added: a request can send at most ${MAX_FILES} files.`);
  }

  const setFile = (i: number, patch: Partial<FormFile>) =>
    change({ ...value, files: value.files.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  const full = value.files.length + uploads.length >= MAX_FILES;
  const rows = value.files.length + uploads.length + failures.length;

  return (
    <div className="grid gap-5">
      <section aria-labelledby={fieldsId} className="grid gap-2">
        <h3 id={fieldsId} className="text-sm font-semibold">
          Fields
        </h3>
        <PairRows
          label="Field"
          rows={value.fields}
          onChange={(fields) => change({ ...value, fields })}
        />
      </section>
      <section aria-labelledby={filesId} className="grid gap-2">
        <h3 id={filesId} className="text-sm font-semibold">
          Files
        </h3>
        {rows === 0 ? (
          <p className="text-sm text-muted-text">No files yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table aria-labelledby={filesId} className="w-full text-left text-sm">
              <thead className="bg-surface text-xs text-muted-text">
                <tr>
                  <th scope="col" className="w-1/4 px-3 py-2 font-medium">
                    Field name
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    File
                  </th>
                  <th scope="col" className="w-28 px-3 py-2 font-medium">
                    Size
                  </th>
                  <th scope="col" className="w-24 px-3 py-2 font-medium">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {value.files.map((f, i) => (
                  <tr key={f.fileId} className="border-t border-border">
                    <td className="px-3 py-2">
                      <Input
                        aria-label={`File ${i + 1} field name`}
                        className="font-mono"
                        value={f.field}
                        onChange={(e) => setFile(i, { field: e.currentTarget.value })}
                      />
                    </td>
                    <td className="break-all px-3 py-2">
                      {f.filename} <span className="text-muted-text">· {f.contentType}</span>
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant="outline">{formatBytes(f.sizeBytes)}</Badge>
                    </td>
                    <td className="px-3 py-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={`Remove ${f.filename}`}
                        onClick={() =>
                          change({ ...value, files: value.files.filter((_, j) => j !== i) })
                        }
                      >
                        Remove
                      </Button>
                    </td>
                  </tr>
                ))}
                {uploads.map((u) => (
                  <tr key={u.key} className="border-t border-border">
                    <td className="px-3 py-2 text-muted-text">file</td>
                    <td className="grid gap-1 px-3 py-2">
                      <span className="break-all">{u.filename}</span>
                      <span
                        role="progressbar"
                        aria-label={`Uploading ${u.filename}`}
                        className="block h-1.5 w-full animate-pulse rounded-full bg-primary motion-reduce:animate-none"
                      />
                    </td>
                    <td className="px-3 py-2 text-muted-text">Uploading…</td>
                    <td className="px-3 py-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={`Cancel uploading ${u.filename}`}
                        onClick={() => u.abort.abort()}
                      >
                        Cancel
                      </Button>
                    </td>
                  </tr>
                ))}
                {failures.map((f) => (
                  <tr key={f.key} className="border-t border-border bg-surface">
                    <td colSpan={3} className="px-3 py-2">
                      <span role="alert" className="text-danger">
                        <X aria-hidden="true" className="mr-1 inline size-4" />
                        {f.text}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setFailures((all) => all.filter((x) => x.key !== f.key))}
                      >
                        Dismiss
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={input}
            type="file"
            multiple
            aria-label="File to add"
            tabIndex={-1}
            className="sr-only"
            onChange={(e) => {
              pick(e.currentTarget.files);
              e.currentTarget.value = '';
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={full}
            onClick={() => input.current?.click()}
          >
            <Plus aria-hidden="true" />
            Add file
          </Button>
          <p className="text-xs text-muted-text">
            Up to {MAX_FILES} files, 10 MB each unless the server is set otherwise. Sent as
            multipart/form-data; Runvey sets the Content-Type header for you.
          </p>
        </div>
      </section>
    </div>
  );
}
