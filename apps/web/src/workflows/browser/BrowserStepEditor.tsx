import { MAX_ACTIONS } from '@runvey/contracts';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/ui/button.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs.tsx';
import { ActionRow } from './ActionRow.tsx';
import { BrowserSettingsPanel } from './BrowserSettings.tsx';
import { type BrowserDraft, newAction, newExtract } from './browser-draft.ts';
import { ExtractRow } from './ExtractRow.tsx';

const count = (n: number) => (n > 0 ? ` ${n}` : '');

const move = <T,>(list: T[], from: number, to: number): T[] => {
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
};

// A browser step's actions, extracts and settings. One action is open at a time; viewers can
// open them to read, but every field is disabled.
export function BrowserStepEditor({
  value,
  onChange,
  lastValues,
  readOnly,
}: {
  value: BrowserDraft;
  onChange: (next: BrowserDraft) => void;
  lastValues: Record<string, string> | undefined;
  readOnly: boolean;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const setActions = (actions: BrowserDraft['actions']) => onChange({ ...value, actions });
  const setExtracts = (extracts: BrowserDraft['extracts']) => onChange({ ...value, extracts });
  return (
    <Tabs defaultValue="actions">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <TabsList aria-label="Browser step" className="flex-1">
          <TabsTrigger value="actions">Actions{count(value.actions.length)}</TabsTrigger>
          <TabsTrigger value="extracts">Extract{count(value.extracts.length)}</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
        <span className="shrink-0 whitespace-nowrap rounded-sm border border-border px-1.5 text-xs text-muted-text">
          Chromium · 1280×800
        </span>
      </div>

      <TabsContent value="actions" className="grid gap-2 pt-3">
        {value.actions.length === 0 ? (
          <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-text">
            No actions yet. Add one, starting with Go to.
          </p>
        ) : (
          <ol aria-label="Actions" className="grid gap-1">
            {value.actions.map((a, i) => (
              <ActionRow
                key={a.key}
                index={i}
                count={value.actions.length}
                draft={a}
                open={a.key === openKey}
                onOpen={() => setOpenKey(a.key === openKey ? null : a.key)}
                onChange={(action) =>
                  setActions(value.actions.map((x) => (x.key === a.key ? { ...x, action } : x)))
                }
                onMove={(by) => setActions(move(value.actions, i, i + by))}
                onRemove={() => {
                  setActions(value.actions.filter((x) => x.key !== a.key));
                  setOpenKey(null);
                }}
                readOnly={readOnly}
              />
            ))}
          </ol>
        )}
        {!readOnly ? (
          <Button
            variant="outline"
            size="sm"
            className="justify-self-start"
            disabled={value.actions.length >= MAX_ACTIONS}
            onClick={() => {
              const a = newAction();
              setActions([...value.actions, a]);
              setOpenKey(a.key);
            }}
          >
            <Plus aria-hidden="true" />
            Add action
          </Button>
        ) : null}
      </TabsContent>

      <TabsContent value="extracts" className="grid gap-2 pt-3">
        {value.extracts.length === 0 ? (
          <p className="text-sm text-muted-text">
            Nothing is saved for later steps yet. An extract keeps a value from a response, the
            page, its URL, a cookie or storage.
          </p>
        ) : (
          <fieldset disabled={readOnly} className="min-w-0">
            <ol aria-label="Extracts" className="grid gap-2">
              {value.extracts.map((e, i) => (
                <ExtractRow
                  key={e.key}
                  index={i}
                  draft={e}
                  onChange={(extract) =>
                    setExtracts(
                      value.extracts.map((x) => (x.key === e.key ? { ...x, extract } : x)),
                    )
                  }
                  onRemove={() => setExtracts(value.extracts.filter((x) => x.key !== e.key))}
                  lastValue={lastValues?.[e.extract.variable]}
                  readOnly={readOnly}
                />
              ))}
            </ol>
          </fieldset>
        )}
        {!readOnly ? (
          <Button
            variant="outline"
            size="sm"
            className="justify-self-start"
            onClick={() => setExtracts([...value.extracts, newExtract()])}
          >
            <Plus aria-hidden="true" />
            Add extract
          </Button>
        ) : null}
      </TabsContent>

      <TabsContent value="settings" className="pt-3">
        <fieldset disabled={readOnly} className="min-w-0">
          <BrowserSettingsPanel
            value={value.settings}
            onChange={(settings) => onChange({ ...value, settings })}
          />
        </fieldset>
      </TabsContent>
    </Tabs>
  );
}
