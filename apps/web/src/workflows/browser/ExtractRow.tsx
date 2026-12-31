import type { BrowserExtract } from '@runvey/contracts';
import { X } from 'lucide-react';
import { FormField } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { EXTRACT_LABELS, type ExtractDraft, withSource } from './browser-draft.ts';

const SOURCES = Object.keys(EXTRACT_LABELS) as BrowserExtract['source'][];

// One value a browser step saves as a variable for later steps: where it comes from and how to
// find it there.
export function ExtractRow({
  index,
  draft,
  onChange,
  onRemove,
  lastValue,
  readOnly,
}: {
  index: number;
  draft: ExtractDraft;
  onChange: (extract: BrowserExtract) => void;
  onRemove: () => void;
  lastValue: string | undefined;
  readOnly: boolean;
}) {
  const e = draft.extract;
  const n = index + 1;
  const label = (what: string) => `Extract ${n} ${what}`;
  const blank = (key: string, value: string | undefined) => {
    const next: Record<string, unknown> = { ...e };
    if (value) next[key] = value;
    else delete next[key];
    onChange(next as BrowserExtract);
  };
  return (
    <li className="grid gap-3 rounded-md border border-border p-3">
      <div className="grid gap-3 @md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @md:items-end">
        <FormField
          label={label('variable')}
          hint={lastValue !== undefined ? `Last run: ${lastValue}` : undefined}
        >
          <Input
            className="font-mono"
            value={e.variable}
            onChange={(ev) => onChange({ ...e, variable: ev.currentTarget.value })}
          />
        </FormField>
        <FormField label={label('source')}>
          <NativeSelect
            value={e.source}
            onChange={(ev) =>
              onChange(withSource(e, ev.currentTarget.value as BrowserExtract['source']))
            }
          >
            {SOURCES.map((s) => (
              <option key={s} value={s}>
                {EXTRACT_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        {!readOnly ? (
          <Button variant="ghost" size="icon" aria-label={`Remove extract ${n}`} onClick={onRemove}>
            <X aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      <div className="grid gap-3 @md:grid-cols-2">
        {e.source === 'response' ? (
          <>
            <FormField
              label={label('URL contains')}
              error={e.urlContains.trim() ? undefined : 'Enter part of the response URL.'}
            >
              <Input
                className="font-mono"
                value={e.urlContains}
                onChange={(ev) => onChange({ ...e, urlContains: ev.currentTarget.value })}
              />
            </FormField>
            <FormField label={label('from')}>
              <NativeSelect
                value={e.from ?? 'body'}
                onChange={(ev) =>
                  blank(
                    'from',
                    ev.currentTarget.value === 'body' ? undefined : ev.currentTarget.value,
                  )
                }
              >
                <option value="body">Body</option>
                <option value="headers">Headers</option>
                <option value="status">Status</option>
              </NativeSelect>
            </FormField>
            {e.from !== 'status' ? (
              <FormField label={label('JSONPath')} hint="Optional, such as $.id. Empty: all of it.">
                <Input
                  className="font-mono"
                  value={e.jsonPath ?? ''}
                  onChange={(ev) => blank('jsonPath', ev.currentTarget.value)}
                />
              </FormField>
            ) : null}
          </>
        ) : null}
        {e.source === 'cookie' ? (
          <FormField label={label('cookie name')}>
            <Input
              className="font-mono"
              value={e.cookieName}
              onChange={(ev) => onChange({ ...e, cookieName: ev.currentTarget.value })}
            />
          </FormField>
        ) : null}
        {e.source === 'localStorage' || e.source === 'sessionStorage' ? (
          <FormField label={label('key')}>
            <Input
              className="font-mono"
              value={e.key}
              onChange={(ev) => onChange({ ...e, key: ev.currentTarget.value })}
            />
          </FormField>
        ) : null}
        {e.source === 'url' ? (
          <FormField
            label={label('pattern')}
            hint="Optional regular expression; its first group is kept, such as /orders/(\w+)."
          >
            <Input
              className="font-mono"
              value={e.regex ?? ''}
              onChange={(ev) => blank('regex', ev.currentTarget.value)}
            />
          </FormField>
        ) : null}
        {e.source === 'dom' ? (
          <>
            <FormField label={label('selector')}>
              <Input
                className="font-mono"
                value={e.selector}
                onChange={(ev) => onChange({ ...e, selector: ev.currentTarget.value })}
              />
            </FormField>
            <FormField label={label('from')}>
              <NativeSelect
                value={e.from ?? 'text'}
                onChange={(ev) =>
                  blank(
                    'from',
                    ev.currentTarget.value === 'text' ? undefined : ev.currentTarget.value,
                  )
                }
              >
                <option value="text">Its text</option>
                <option value="value">An input's value</option>
              </NativeSelect>
            </FormField>
            <FormField label={label('attribute')} hint="Optional, such as href.">
              <Input
                className="font-mono"
                value={e.attribute ?? ''}
                onChange={(ev) => blank('attribute', ev.currentTarget.value)}
              />
            </FormField>
          </>
        ) : null}
      </div>
    </li>
  );
}
