import type { PollOptions as PollContract } from '@runvey/contracts';
import { FormField } from '@/components/FormField.tsx';
import { AssertionsEditor } from '@/requests/AssertionsEditor.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { NEW_POLL, type PollDraft } from './step-draft.ts';

// Repeat the request until its conditions pass, it hits a stop condition, or time runs out.
export function PollOptions({
  value,
  onChange,
}: {
  value: PollDraft | null;
  onChange: (next: PollDraft | null) => void;
}) {
  const set = (patch: Partial<PollDraft>) => value && onChange({ ...value, ...patch });
  return (
    <div className="@container grid gap-4">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={value !== null}
          onChange={(e) => onChange(e.currentTarget.checked ? structuredClone(NEW_POLL) : null)}
        />
        Poll until it passes
      </label>
      {value ? (
        <>
          <div className="grid gap-2">
            <h3 className="text-xs font-medium text-muted-text">Until</h3>
            <AssertionsEditor
              value={value.until}
              onChange={(until) => set({ until })}
              rowLabel="Until"
              addLabel="Add condition"
              emptyText="Add at least one condition to wait for."
            />
          </div>
          <div className="grid gap-2">
            <h3 className="text-xs font-medium text-muted-text">Stop early when</h3>
            <AssertionsEditor
              value={value.failWhen}
              onChange={(failWhen) => set({ failWhen })}
              rowLabel="Stop when"
              addLabel="Add stop condition"
              emptyText="Optional: fail at once when the answer shows it will never pass."
            />
          </div>
          <div className="grid gap-3 @md:grid-cols-3">
            <FormField label="Every (seconds)" hint="From 0.5 to 60.">
              <Input
                inputMode="decimal"
                value={value.intervalS}
                onChange={(e) => set({ intervalS: e.currentTarget.value })}
              />
            </FormField>
            <FormField label="Give up after (seconds)" hint="Up to 1800.">
              <Input
                inputMode="numeric"
                value={value.timeoutS}
                onChange={(e) => set({ timeoutS: e.currentTarget.value })}
              />
            </FormField>
            <FormField label="Backoff">
              <NativeSelect
                value={value.backoff}
                onChange={(e) => set({ backoff: e.currentTarget.value as PollContract['backoff'] })}
              >
                <option value="none">Same wait each time</option>
                <option value="linear">Longer each time</option>
                <option value="exponential">Doubling</option>
              </NativeSelect>
            </FormField>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={value.honourRetryAfter}
              onChange={(e) => set({ honourRetryAfter: e.currentTarget.checked })}
            />
            Wait as long as the API's Retry-After asks (up to 60 s)
          </label>
        </>
      ) : null}
    </div>
  );
}
