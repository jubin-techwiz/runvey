import {
  DiscoverRequest,
  DiscoverResponse,
  type ImportRequest,
  ImportResult,
  type SpecGroup,
} from '@runvey/contracts';
import { type FormEvent, useState } from 'react';
import { api } from '@/api/client.ts';
import { useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { Textarea } from '@/ui/textarea.tsx';

// A problem with what was entered, shown next to the field rather than as a server error.
class FieldProblem extends Error {}

export const MAX_SPEC_BYTES = 30 * 1024 * 1024;
type Source = 'url' | 'file' | 'paste' | 'postman';

// Reads a chosen file for the import request; the server limit is checked here first so a
// large file fails at once, without uploading it.
export async function readDefinitionFile(
  file: File | null,
): Promise<{ content: string; fileName: string }> {
  if (!file) throw new Error('Choose a file to import.');
  if (file.size > MAX_SPEC_BYTES) throw new Error('This file is larger than 30 MB.');
  return { content: await file.text(), fileName: file.name };
}

export function FilePicker({
  label,
  hint,
  accept,
  file,
  onChange,
  error,
}: {
  label: string;
  hint: string;
  accept: string;
  file: File | null;
  onChange: (file: File | null) => void;
  error?: string | undefined;
}) {
  return (
    <FormField label={label} hint={file ? `${file.name} · ${hint}` : hint} error={error}>
      <Input
        type="file"
        accept={accept}
        className="h-auto py-1.5 file:mr-3 file:rounded file:border-0 file:bg-surface-hover file:px-2 file:py-1 file:text-sm file:text-text"
        onChange={(e) => onChange(e.currentTarget.files?.[0] ?? null)}
      />
    </FormField>
  );
}

// Brings in an OpenAPI (2 or 3) or Postman (2.x) definition from a URL, a file or pasted text.
export function ImportDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: (result: ImportResult) => void;
}) {
  const workspaceId = useCurrentWorkspaceId();
  const [tab, setTab] = useState<Source>('url');
  const [url, setUrl] = useState('');
  const [groups, setGroups] = useState<SpecGroup[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [postman, setPostman] = useState<File | null>(null);
  const [pasted, setPasted] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setTab('url');
    setUrl('');
    setGroups(null);
    setChosen('');
    setFile(null);
    setPostman(null);
    setPasted('');
    setFieldError(null);
    setFailure(null);
  };
  const close = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const send = (body: ImportRequest) =>
    api('POST', '/imports', { body, schema: ImportResult, workspaceId });

  // A URL may be a definition, or a docs page listing several: then you choose one.
  async function fromUrl(): Promise<ImportResult | null> {
    if (groups && chosen) return send({ url: chosen });
    const parsed = DiscoverRequest.shape.url.safeParse(url.trim());
    if (!parsed.success)
      throw new FieldProblem(parsed.error.issues[0]?.message ?? 'Check the URL.');
    const found = await api('POST', '/imports/discover', {
      body: { url: parsed.data },
      schema: DiscoverResponse,
      workspaceId,
    });
    if (found.kind === 'definition') return send({ url: parsed.data });
    if (found.groups.length === 1 && found.groups[0]) return send({ url: found.groups[0].url });
    setGroups(found.groups);
    const primary = found.groups.find((g) => g.name === found.primaryName) ?? found.groups[0];
    setChosen(primary?.url ?? '');
    return null;
  }

  async function body(): Promise<ImportResult | null> {
    if (tab === 'url') return fromUrl();
    if (tab === 'paste') {
      if (!pasted.trim()) throw new FieldProblem('Paste a definition.');
      return send({ content: pasted });
    }
    let request: ImportRequest;
    try {
      request = await readDefinitionFile(tab === 'file' ? file : postman);
    } catch (err) {
      throw new FieldProblem(err instanceof Error ? err.message : 'Check the file.');
    }
    return send(request);
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFieldError(null);
    setFailure(null);
    setBusy(true);
    try {
      const result = await body();
      if (result) {
        onImported(result);
        close(false);
      }
    } catch (err) {
      if (err instanceof FieldProblem) setFieldError(err.message);
      else setFailure(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const fieldErrorFor = (t: Source) => (tab === t && fieldError ? fieldError : undefined);

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import API</DialogTitle>
          <DialogDescription>OpenAPI 2 or 3, or a Postman collection (v2.x).</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={onSubmit} className="grid gap-4">
          <Tabs
            value={tab}
            onValueChange={(v) => {
              setTab(v as Source);
              setFieldError(null);
              setFailure(null);
            }}
          >
            <TabsList aria-label="Import from">
              <TabsTrigger value="url">URL</TabsTrigger>
              <TabsTrigger value="file">File</TabsTrigger>
              <TabsTrigger value="paste">Paste</TabsTrigger>
              <TabsTrigger value="postman">Postman</TabsTrigger>
            </TabsList>
            <TabsContent value="url" className="grid gap-4 pt-4">
              <FormField
                label="Definition or docs URL"
                hint="Paste the spec URL or the Swagger UI page. Runvey finds the definition."
                error={fieldErrorFor('url')}
              >
                <Input
                  className="font-mono"
                  inputMode="url"
                  autoComplete="off"
                  placeholder="https://api.example.com/openapi.json"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.currentTarget.value);
                    setGroups(null);
                  }}
                />
              </FormField>
              {groups ? (
                <fieldset className="grid gap-2">
                  <legend className="mb-1 text-sm font-medium text-text" id="found-groups">
                    Found {groups.length} definitions
                  </legend>
                  <div role="radiogroup" aria-labelledby="found-groups" className="grid gap-1.5">
                    {groups.map((g) => (
                      <label
                        key={g.url}
                        className="flex items-start gap-2.5 rounded-md border border-border px-3 py-2 text-sm"
                      >
                        <input
                          type="radio"
                          name="group"
                          value={g.url}
                          checked={chosen === g.url}
                          onChange={() => setChosen(g.url)}
                          className="mt-0.5 accent-primary"
                        />
                        <span className="grid min-w-0">
                          <span className="font-medium text-text">{g.name}</span>
                          <span className="truncate font-mono text-xs text-muted-text">
                            {g.url}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : null}
            </TabsContent>
            <TabsContent value="file" className="pt-4">
              <FilePicker
                label="Definition file"
                hint="JSON or YAML, up to 30 MB"
                accept=".json,.yaml,.yml,application/json,application/yaml"
                file={file}
                onChange={setFile}
                error={fieldErrorFor('file')}
              />
            </TabsContent>
            <TabsContent value="paste" className="pt-4">
              <FormField label="Definition" error={fieldErrorFor('paste')}>
                <Textarea
                  rows={10}
                  className="font-mono text-xs"
                  spellCheck={false}
                  value={pasted}
                  onChange={(e) => setPasted(e.currentTarget.value)}
                />
              </FormField>
            </TabsContent>
            <TabsContent value="postman" className="pt-4">
              <FilePicker
                label="Postman collection"
                hint="Folders become tags. Collection variables become source variables."
                accept=".json,application/json"
                file={postman}
                onChange={setPostman}
                error={fieldErrorFor('postman')}
              />
            </TabsContent>
          </Tabs>
          <FormAlert message={failure} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Importing…' : 'Import'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
