import { type ApiDraftCall, HttpMethod } from '@runvey/contracts';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { FormField } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Textarea } from '@/ui/textarea.tsx';

const linesOf = (record: Record<string, string>, sep: string) =>
  Object.entries(record)
    .map(([k, v]) => `${k}${sep}${v}`)
    .join('\n');

function recordOf(text: string, sep: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf(sep);
    if (at <= 0) continue;
    out[line.slice(0, at).trim()] = line.slice(at + sep.length).trim();
  }
  return out;
}

const bodyText = (b: unknown) =>
  b === undefined ? '' : typeof b === 'string' ? b : JSON.stringify(b, null, 2);

// One call of the draft: what it sends. Extracts and checks come from what was recorded.
export function CallEditor({
  call,
  onChange,
  onRemove,
}: {
  call: ApiDraftCall;
  onChange: (patch: Partial<Omit<ApiDraftCall, 'id'>>) => void;
  onRemove: () => void;
}) {
  const [query, setQuery] = useState(() => linesOf(call.queryParams, '='));
  const [headers, setHeaders] = useState(() => linesOf(call.headers, ': '));
  const [body, setBody] = useState(() => bodyText(call.body));
  const [bodyError, setBodyError] = useState<string | undefined>();
  return (
    <section aria-label={`Call ${call.name}`} className="grid content-start gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="truncate text-sm font-semibold">{call.name}</h3>
        <Button variant="ghost" size="sm" onClick={onRemove}>
          <Trash2 aria-hidden="true" />
          Remove call
        </Button>
      </div>
      <FormField label="Name">
        <Input value={call.name} onChange={(e) => onChange({ name: e.currentTarget.value })} />
      </FormField>
      <div className="grid gap-3 sm:grid-cols-[8rem_minmax(0,1fr)]">
        <FormField label="Method">
          <NativeSelect
            value={call.method}
            onChange={(e) => onChange({ method: e.currentTarget.value as HttpMethod })}
          >
            {HttpMethod.options.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Path" hint="Relative to the environment's base URL.">
          <Input
            className="font-mono"
            value={call.path}
            onChange={(e) => onChange({ path: e.currentTarget.value })}
          />
        </FormField>
      </div>
      <FormField label="Query" hint="One name=value per line.">
        <Textarea
          rows={2}
          className="font-mono"
          value={query}
          onChange={(e) => {
            setQuery(e.currentTarget.value);
            onChange({ queryParams: recordOf(e.currentTarget.value, '=') });
          }}
        />
      </FormField>
      <FormField label="Headers" hint="One Name: value per line. Cookies are never copied.">
        <Textarea
          rows={3}
          className="font-mono"
          value={headers}
          onChange={(e) => {
            setHeaders(e.currentTarget.value);
            onChange({ headers: recordOf(e.currentTarget.value, ':') });
          }}
        />
      </FormField>
      <FormField label="Body" error={bodyError}>
        <Textarea
          rows={5}
          className="font-mono"
          value={body}
          onChange={(e) => setBody(e.currentTarget.value)}
          onBlur={() => {
            if (!body.trim()) {
              setBodyError(undefined);
              return onChange({ body: undefined });
            }
            try {
              onChange({ body: JSON.parse(body) as unknown });
              setBodyError(undefined);
            } catch {
              setBodyError('This is not JSON, so it is sent as text.');
              onChange({ body });
            }
          }}
        />
      </FormField>
      {call.extracts.length > 0 ? (
        <p className="text-xs text-muted-text">
          Saves {call.extracts.map((x) => `{{${x.variable}}} from ${x.jsonPath}`).join(', ')}
        </p>
      ) : null}
      {call.assertions.length > 0 ? (
        <p className="text-xs text-muted-text">
          {call.assertions.length} {call.assertions.length === 1 ? 'check' : 'checks'} from the
          recorded answer.
        </p>
      ) : null}
    </section>
  );
}
