import { type ApiSource, ReimportPreview, type ReimportPreviewRequest } from '@runvey/contracts';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { FilePicker, readDefinitionFile } from './ImportDialog.tsx';

export function requestPreview(
  workspaceId: string | null,
  source: ApiSource,
  body: ReimportPreviewRequest,
) {
  return api('POST', `/sources/${encodeURIComponent(source.id)}/reimport/preview`, {
    body,
    schema: ReimportPreview,
    workspaceId,
  });
}

// A file or pasted API has no address to fetch again: you give the new version.
export function ReimportDialog({
  source,
  open,
  onOpenChange,
  onPreview,
}: {
  source: ApiSource;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPreview: (preview: ReimportPreview) => void;
}) {
  const workspaceId = useCurrentWorkspaceId();
  const [tab, setTab] = useState<'file' | 'paste'>(source.origin === 'file' ? 'file' : 'paste');
  const [file, setFile] = useState<File | null>(null);
  const [pasted, setPasted] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFieldError(null);
    setFailure(null);
    let content: string;
    try {
      if (tab === 'paste') {
        if (!pasted.trim()) throw new Error('Paste a definition.');
        content = pasted;
      } else {
        content = (await readDefinitionFile(file)).content;
      }
    } catch (err) {
      setFieldError(err instanceof Error ? err.message : 'Check the definition.');
      return;
    }
    setBusy(true);
    try {
      onPreview(await requestPreview(workspaceId, source, { content }));
      onOpenChange(false);
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Re-import {source.name}</DialogTitle>
          <DialogDescription>
            Give the new version. Runvey compares it with what's imported; nothing changes until you
            apply it.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={onSubmit} className="grid gap-4">
          <Tabs value={tab} onValueChange={(v) => setTab(v as 'file' | 'paste')}>
            <TabsList aria-label="New version from">
              <TabsTrigger value="file">File</TabsTrigger>
              <TabsTrigger value="paste">Paste</TabsTrigger>
            </TabsList>
            <TabsContent value="file" className="pt-4">
              <FilePicker
                label="Definition file"
                hint="JSON or YAML, up to 30 MB"
                accept=".json,.yaml,.yml,application/json,application/yaml"
                file={file}
                onChange={setFile}
                error={tab === 'file' ? (fieldError ?? undefined) : undefined}
              />
            </TabsContent>
            <TabsContent value="paste" className="pt-4">
              <FormField
                label="Definition"
                error={tab === 'paste' ? (fieldError ?? undefined) : undefined}
              >
                <Textarea
                  rows={10}
                  className="font-mono text-xs"
                  spellCheck={false}
                  value={pasted}
                  onChange={(e) => setPasted(e.currentTarget.value)}
                />
              </FormField>
            </TabsContent>
          </Tabs>
          <FormAlert message={failure} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Comparing…' : 'Compare'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
