import { useState } from 'react';
import { FormField } from '@/components/FormField.tsx';
import { METHODS } from '@/requests/request-draft.ts';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { CopyButton, LocalNote, Segmented } from '../parts.tsx';
import type { ToolProps } from '../registry.ts';
import {
  SNIPPET_LABELS,
  SNIPPET_LANGS,
  type SnippetLang,
  type SnippetRequest,
  snippet,
} from './templates.ts';

const isRequest = (v: unknown): v is SnippetRequest =>
  typeof v === 'object' && v !== null && 'method' in v && 'url' in v && 'headers' in v;

// Headers as a person types them: one "Name: value" per line.
const headersText = (h: [string, string][]) => h.map(([n, v]) => `${n}: ${v}`).join('\n');
function parseHeaders(text: string): [string, string][] {
  const out: [string, string][] = [];
  for (const line of text.split('\n')) {
    const at = line.indexOf(':');
    const name = (at === -1 ? line : line.slice(0, at)).trim();
    if (name) out.push([name, at === -1 ? '' : line.slice(at + 1).trim()]);
  }
  return out;
}

export default function SnippetTool({ seed }: ToolProps) {
  const start = isRequest(seed) ? seed : null;
  const [method, setMethod] = useState(start?.method ?? 'GET');
  const [url, setUrl] = useState(start?.url ?? '');
  const [headers, setHeaders] = useState(start ? headersText(start.headers) : '');
  const [body, setBody] = useState(start?.body ?? '');
  const [lang, setLang] = useState<SnippetLang>('curl');

  const code = url.trim()
    ? snippet(
        {
          method,
          url: url.trim(),
          headers: parseHeaders(headers),
          body: body === '' ? null : body,
        },
        lang,
      )
    : '';

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start gap-2">
        <div className="w-32">
          <FormField label="Method">
            <NativeSelect value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </div>
        <div className="min-w-60 flex-1">
          <FormField label="URL" hint="{{variables}} stay as written.">
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://api.example.com/orders"
              className="font-mono"
            />
          </FormField>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <FormField label="Headers" hint="One per line, as Name: value.">
          <Textarea
            value={headers}
            onChange={(e) => setHeaders(e.target.value)}
            rows={4}
            className="font-mono"
          />
        </FormField>
        <FormField label="Body">
          <Textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={4}
            className="font-mono"
          />
        </FormField>
      </div>
      <section aria-label="Snippet" className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented
            legend="Language"
            value={lang}
            options={SNIPPET_LANGS}
            labels={SNIPPET_LABELS}
            onChange={setLang}
          />
          <CopyButton text={code} />
        </div>
        <figure aria-label="Code">
          <pre className="max-h-96 min-h-24 overflow-auto rounded-md border border-border bg-surface p-3 font-mono text-xs">
            <code>{code || 'Enter a URL to see the code.'}</code>
          </pre>
        </figure>
      </section>
      <LocalNote />
    </div>
  );
}
