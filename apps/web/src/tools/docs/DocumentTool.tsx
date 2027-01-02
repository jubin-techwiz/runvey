import { useMemo, useState } from 'react';
import { apiBlob } from '@/api/client.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { download, formatBytes } from '../parts.tsx';
import { PreviewFrame } from '../preview.tsx';
import type { ToolProps } from '../registry.ts';
import { buildDocument } from './build-document.ts';

type Format = 'markdown' | 'html';
type Paper = 'a4' | 'letter';
const MAX_FILE = 1024 * 1024;

export const PDF_NOTE =
  "To make the PDF, the document is sent to this Runvey server. It isn't kept.";

// A file name from the title: letters, digits and dashes.
const fileName = (title: string, ext: string) =>
  `${
    title
      .trim()
      .replace(/[^\w.-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'document'
  }.${ext}`;

export default function DocumentTool(_: ToolProps) {
  const [format, setFormat] = useState<Format>('markdown');
  const [title, setTitle] = useState('Document');
  const [paper, setPaper] = useState<Paper>('a4');
  const [source, setSource] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const html = useMemo(
    () => buildDocument(source, format, title.trim() || 'Document'),
    [source, format, title],
  );

  const openFile = async (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (file.size > MAX_FILE)
      return setError(`This file is ${formatBytes(file.size)}. Files up to 1 MB work here.`);
    setFormat(/\.html?$/i.test(file.name) ? 'html' : 'markdown');
    setTitle(file.name.replace(/\.[^.]+$/, ''));
    setSource(await file.text());
  };

  const pdf = async () => {
    setBusy(true);
    setError(null);
    try {
      const blob = await apiBlob('POST', '/tools/pdf', {
        body: { html, title: title.trim() || 'Document', paper },
      });
      download(fileName(title, 'pdf'), new Uint8Array(await blob.arrayBuffer()), 'application/pdf');
    } catch (err) {
      setError(formErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-40">
          <FormField label="Format">
            <NativeSelect value={format} onChange={(e) => setFormat(e.target.value as Format)}>
              <option value="markdown">Markdown</option>
              <option value="html">HTML</option>
            </NativeSelect>
          </FormField>
        </div>
        <div className="min-w-48 flex-1">
          <FormField label="Title">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
          </FormField>
        </div>
        <div className="w-32">
          <FormField label="Paper">
            <NativeSelect value={paper} onChange={(e) => setPaper(e.target.value as Paper)}>
              <option value="a4">A4</option>
              <option value="letter">Letter</option>
            </NativeSelect>
          </FormField>
        </div>
      </div>
      <FormField
        label="Source"
        hint="Markdown or HTML. Scripts, forms and anything remote are removed."
      >
        <Textarea
          value={source}
          onChange={(e) => setSource(e.target.value)}
          rows={10}
          className="font-mono"
        />
      </FormField>
      <FormField label="Or open a file" hint="Markdown, text or HTML, up to 1 MB.">
        <input
          type="file"
          accept=".md,.markdown,.txt,.html,.htm,text/markdown,text/plain,text/html"
          className="text-sm"
          onChange={(e) => void openFile(e.target.files?.[0])}
        />
      </FormField>
      <FormAlert message={error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          disabled={!source.trim()}
          onClick={() => download(fileName(title, 'html'), html, 'text/html')}
        >
          Download HTML
        </Button>
        {/* Busy, the button stays focusable (aria-disabled): disabling it would drop focus. */}
        <Button
          disabled={!source.trim()}
          aria-disabled={busy || undefined}
          onClick={() => (busy ? undefined : void pdf())}
        >
          {busy ? 'Making the PDF…' : 'Download PDF'}
        </Button>
      </div>
      <p className="text-xs text-muted-text">{PDF_NOTE}</p>
      <PreviewFrame html={html} />
    </div>
  );
}
