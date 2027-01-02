import {
  BROWSER_ACTION_TYPES,
  type BrowserAction,
  type BrowserActionTarget,
  type BrowserActionType,
  BrowserWaitUntil,
  matchWebApp,
} from '@runvey/contracts';
import { ArrowDown, ArrowUp, Info, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { FormField } from '@/components/FormField.tsx';
import { useCurrentEnvironment } from '@/environments/use-environment.ts';
import { cn } from '@/lib/utils.ts';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import {
  ACTION_LABELS,
  type ActionDraft,
  actionTarget,
  hasTarget,
  isLocated,
  MAX_FALLBACKS,
  retype,
} from './browser-draft.ts';

const WAIT_UNTIL_LABELS: Record<BrowserWaitUntil, string> = {
  load: 'Page load',
  domcontentloaded: 'Page structure ready (DOMContentLoaded)',
  networkidle: 'Network quiet',
};

type Fields = Record<string, unknown>;

// Sets a field, or leaves it out when it is blank, so optional fields aren't saved empty.
function withField(a: BrowserAction, key: string, value: unknown): BrowserAction {
  const next: Fields = { ...(a as Fields) };
  if (value === undefined || value === '' || value === false) delete next[key];
  else next[key] = value;
  return next as BrowserAction;
}

const msOrUndefined = (v: string) => {
  const n = Number(v);
  return v.trim() && Number.isFinite(n) ? Math.round(n) : undefined;
};

function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="size-4 accent-primary"
        checked={checked}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      {label}
    </label>
  );
}

function Fallbacks({
  value,
  onChange,
  readOnly,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  readOnly: boolean;
}) {
  return (
    <div className="grid gap-1.5">
      <span className="text-sm font-medium">
        Fallback selectors · {value.length} of {MAX_FALLBACKS}
      </span>
      {value.map((sel, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fallbacks are plain strings in order
        <div key={i} className="flex items-center gap-2">
          <span className="w-4 text-right font-mono text-xs text-muted-text">{i + 1}</span>
          <Input
            aria-label={`Fallback ${i + 1}`}
            className="font-mono"
            value={sel}
            onChange={(e) => onChange(value.map((s, j) => (j === i ? e.currentTarget.value : s)))}
          />
          {!readOnly ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Remove fallback ${i + 1}`}
              onClick={() => onChange(value.filter((_, j) => j !== i))}
            >
              <X aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      ))}
      {!readOnly ? (
        <Button
          variant="outline"
          size="sm"
          className="justify-self-start"
          disabled={value.length >= MAX_FALLBACKS}
          onClick={() => onChange([...value, ''])}
        >
          <Plus aria-hidden="true" />
          Add fallback
        </Button>
      ) : null}
      <p className="text-xs text-muted-text">
        If the selector finds nothing, each fallback gets 2 s, in order. A click is never repeated
        once the element was found, so a form is not sent twice.
      </p>
    </div>
  );
}

// A full address on a web app of the current environment: offer its name, so the step runs on
// every environment that has the web app.
function WebAppHint({ url, onUse }: { url: string; onUse: (url: string) => void }) {
  const env = useCurrentEnvironment();
  const [changed, setChanged] = useState(false);
  const m = env ? matchWebApp(url, env.webApps) : null;
  if (!env || !m)
    return changed ? (
      <p role="status" className="text-xs text-muted-text">
        Changed. Save the workflow to keep it.
      </p>
    ) : null;
  const ref = `{{${m.name}}}`;
  return (
    <div className="flex gap-2 rounded-md border border-primary/60 px-3 py-2 text-sm">
      <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-text" />
      <div className="grid justify-items-start gap-2">
        <p>{`This is ${m.name} in ${env.name}. Use ${ref} so it runs on every environment.`}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            onUse(`${ref}${m.rest}`);
            setChanged(true);
          }}
        >
          {`Use ${ref}`}
        </Button>
      </div>
    </div>
  );
}

function ActionFields({
  action: a,
  onChange,
  readOnly,
}: {
  action: BrowserAction;
  onChange: (a: BrowserAction) => void;
  readOnly: boolean;
}) {
  const set = (key: string, value: unknown) => onChange(withField(a, key, value));
  const f = a as Fields;
  const text = (key: string) => (typeof f[key] === 'string' ? (f[key] as string) : '');
  const num = (key: string) => (typeof f[key] === 'number' ? String(f[key]) : '');
  return (
    <>
      {a.type === 'navigate' ? (
        <>
          <FormField label="URL" hint="Variables such as {{baseUrl}} are filled in when it runs.">
            <Input
              className="font-mono"
              value={a.url}
              onChange={(e) => onChange({ ...a, url: e.currentTarget.value })}
            />
          </FormField>
          {readOnly ? null : <WebAppHint url={a.url} onUse={(url) => onChange({ ...a, url })} />}
        </>
      ) : null}
      {isLocated(a.type) ? (
        <FormField label="Selector">
          <Input
            className="font-mono"
            value={text('selector')}
            onChange={(e) => onChange({ ...a, selector: e.currentTarget.value } as BrowserAction)}
          />
        </FormField>
      ) : null}
      {a.type === 'fill' || a.type === 'type' || a.type === 'select' ? (
        <FormField
          label="Value"
          hint={a.type === 'select' ? 'The option to choose, by its value or label.' : undefined}
        >
          <Input
            value={a.value}
            onChange={(e) => onChange({ ...a, value: e.currentTarget.value })}
          />
        </FormField>
      ) : null}
      {a.type === 'type' ? (
        <FormField label="Delay between keys (ms)">
          <Input
            inputMode="numeric"
            value={num('delayMs')}
            onChange={(e) => set('delayMs', msOrUndefined(e.currentTarget.value))}
          />
        </FormField>
      ) : null}
      {a.type === 'click' ? (
        <>
          <FormField
            label="Wait for a response whose URL contains"
            hint="Optional. The click is done once a matching response arrives."
          >
            <Input
              className="font-mono"
              value={text('awaitResponse')}
              onChange={(e) => set('awaitResponse', e.currentTarget.value)}
            />
          </FormField>
          <Check
            label="Skip it if the element is disabled"
            checked={a.skipIfDisabled === true}
            onChange={(on) => set('skipIfDisabled', on)}
          />
        </>
      ) : null}
      {a.type === 'waitForSelector' ? (
        <>
          <FormField label="State">
            <NativeSelect
              value={a.state ?? 'visible'}
              onChange={(e) =>
                set(
                  'state',
                  e.currentTarget.value === 'visible' ? undefined : e.currentTarget.value,
                )
              }
            >
              <option value="visible">Visible</option>
              <option value="attached">On the page (may be hidden)</option>
              <option value="hidden">Hidden or gone</option>
            </NativeSelect>
          </FormField>
          <Check
            label="Optional: not finding it doesn't fail the step"
            checked={a.optional === true}
            onChange={(on) => set('optional', on)}
          />
        </>
      ) : null}
      {a.type === 'navigate' || a.type === 'waitForNavigation' ? (
        <FormField label="Wait until">
          <NativeSelect
            value={a.waitUntil ?? ''}
            onChange={(e) => set('waitUntil', e.currentTarget.value || undefined)}
          >
            <option value="">The step's setting</option>
            {BrowserWaitUntil.options.map((w) => (
              <option key={w} value={w}>
                {WAIT_UNTIL_LABELS[w]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      ) : null}
      {a.type === 'waitForTimeout' ? (
        <FormField label="Wait (ms)">
          <Input
            inputMode="numeric"
            value={String(a.ms)}
            onChange={(e) => set('ms', msOrUndefined(e.currentTarget.value) ?? 0)}
          />
        </FormField>
      ) : null}
      {a.type === 'waitForResponse' ||
      a.type === 'waitForPopup' ||
      a.type === 'switchToPopup' ||
      a.type === 'closePopup' ? (
        <FormField
          label="URL contains"
          hint={
            a.type === 'waitForResponse' ? undefined : 'Optional. Leave empty for the latest popup.'
          }
        >
          <Input
            className="font-mono"
            value={text('urlContains')}
            onChange={(e) =>
              a.type === 'waitForResponse'
                ? onChange({ ...a, urlContains: e.currentTarget.value })
                : set('urlContains', e.currentTarget.value)
            }
          />
        </FormField>
      ) : null}
      {a.type === 'screenshot' ? (
        <>
          <FormField label="Name" hint="Optional.">
            <Input value={text('name')} onChange={(e) => set('name', e.currentTarget.value)} />
          </FormField>
          <Check
            label="The whole page, not only what's in view"
            checked={a.fullPage === true}
            onChange={(on) => set('fullPage', on)}
          />
        </>
      ) : null}
      {a.type === 'evaluate' ? (
        <FormField label="JavaScript" hint="Runs in the page. What it returns is logged.">
          <Textarea
            rows={4}
            className="font-mono"
            value={a.expression}
            onChange={(e) => onChange({ ...a, expression: e.currentTarget.value })}
          />
        </FormField>
      ) : null}
      {isLocated(a.type) ? (
        <Fallbacks
          value={Array.isArray(f.fallbackSelectors) ? (f.fallbackSelectors as string[]) : []}
          onChange={(next) => onChange({ ...a, fallbackSelectors: next } as BrowserAction)}
          readOnly={readOnly}
        />
      ) : null}
      {isLocated(a.type) || a.type === 'waitForNavigation' || a.type === 'waitForResponse' ? (
        <FormField label="Timeout (ms)" hint="Leave empty to use the step's timeout.">
          <Input
            inputMode="numeric"
            value={num('timeoutMs')}
            onChange={(e) => set('timeoutMs', msOrUndefined(e.currentTarget.value))}
          />
        </FormField>
      ) : null}
      {isLocated(a.type) && a.type !== 'waitForSelector' ? (
        <Check
          label="Keep going if this action fails (the step still fails)"
          checked={f.continueOnFailure === true}
          onChange={(on) => set('continueOnFailure', on)}
        />
      ) : null}
      {hasTarget(a.type) ? (
        <details className="grid gap-2 text-sm">
          <summary className="cursor-pointer text-muted-text">Frame and page</summary>
          <div className="mt-2 grid gap-3">
            <FormField
              label="In frame"
              hint="A CSS selector for the iframe. Empty: the page itself."
            >
              <Input
                className="font-mono"
                value={targetOf(a).frame ?? ''}
                onChange={(e) => set('target', target(a, 'frame', e.currentTarget.value))}
              />
            </FormField>
            <FormField label="On page" hint="main, last-popup, or part of an open page's URL.">
              <Input
                className="font-mono"
                value={targetOf(a).page ?? ''}
                onChange={(e) => set('target', target(a, 'page', e.currentTarget.value))}
              />
            </FormField>
          </div>
        </details>
      ) : null}
    </>
  );
}

const targetOf = (a: BrowserAction): BrowserActionTarget => ('target' in a && a.target) || {};

function target(a: BrowserAction, key: 'frame' | 'page', value: string) {
  const current = { ...targetOf(a) };
  if (value) current[key] = value;
  else delete current[key];
  return Object.keys(current).length > 0 ? current : undefined;
}

// One action in a browser step: a row to pick it, and its fields when it is picked.
export function ActionRow({
  index,
  count,
  draft,
  open,
  onOpen,
  onChange,
  onMove,
  onRemove,
  readOnly,
}: {
  index: number;
  count: number;
  draft: ActionDraft;
  open: boolean;
  onOpen: () => void;
  onChange: (action: BrowserAction) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  readOnly: boolean;
}) {
  const a = draft.action;
  const n = index + 1;
  const where = actionTarget(a);
  return (
    <li
      data-action={`${ACTION_LABELS[a.type]} ${where}`.trim()}
      className={cn(
        'grid gap-3 rounded-md border px-2 py-1.5',
        open ? 'border-focus bg-surface' : 'border-border',
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-expanded={open}
        aria-label={`${n} · ${ACTION_LABELS[a.type]} ${where}`.trim()}
        className="flex min-w-0 items-center gap-3 text-left text-sm outline-none focus-visible:underline"
      >
        <span className="w-5 shrink-0 text-right font-mono text-xs text-muted-text">{n}</span>
        <span className="w-28 shrink-0 font-medium">{ACTION_LABELS[a.type]}</span>
        <span className="truncate font-mono text-xs text-muted-text">{where || '—'}</span>
      </button>
      {open ? (
        <div className="grid gap-3 px-1 pb-2">
          {!readOnly ? (
            <div className="flex items-center justify-end gap-1">
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Move action ${n} up`}
                disabled={index === 0}
                onClick={() => onMove(-1)}
              >
                <ArrowUp aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Move action ${n} down`}
                disabled={index === count - 1}
                onClick={() => onMove(1)}
              >
                <ArrowDown aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove action ${n}`}
                onClick={onRemove}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </div>
          ) : null}
          <fieldset disabled={readOnly} className="grid min-w-0 gap-3">
            <FormField label="Action">
              <NativeSelect
                value={a.type}
                onChange={(e) => onChange(retype(a, e.currentTarget.value as BrowserActionType))}
              >
                {BROWSER_ACTION_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {ACTION_LABELS[t]}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <ActionFields action={a} onChange={onChange} readOnly={readOnly} />
          </fieldset>
        </div>
      ) : null}
    </li>
  );
}
