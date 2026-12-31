import { type BrowserPacing, BrowserWaitUntil } from '@runvey/contracts';
import { FormField } from '@/components/FormField.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import type { SettingsDraft } from './browser-draft.ts';

const PACING_LABELS: Record<BrowserPacing, string> = {
  smart: 'Smart: wait for the page to settle before each action',
  natural: 'Natural: also pause as long as the recording did',
  instant: 'Instant: no waiting between actions',
};

const WAIT_UNTIL_LABELS: Record<BrowserWaitUntil, string> = {
  load: 'Page load',
  domcontentloaded: 'Page structure ready (DOMContentLoaded)',
  networkidle: 'Network quiet',
};

function Check({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 size-4 accent-primary"
        checked={checked}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      <span>
        {label}
        {hint ? <span className="block text-xs text-muted-text">{hint}</span> : null}
      </span>
    </label>
  );
}

// How a browser step runs: pacing, waits and timeouts, what it records, and service workers.
export function BrowserSettingsPanel({
  value: s,
  onChange,
}: {
  value: SettingsDraft;
  onChange: (next: SettingsDraft) => void;
}) {
  const set = <K extends keyof SettingsDraft>(key: K, v: SettingsDraft[K]) =>
    onChange({ ...s, [key]: v });
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-1 gap-4 @md:grid-cols-2">
        <FormField label="Pacing" hint="A run can set its own pacing from Run.">
          <NativeSelect
            value={s.pacing}
            onChange={(e) => set('pacing', e.currentTarget.value as BrowserPacing)}
          >
            {(Object.keys(PACING_LABELS) as BrowserPacing[]).map((p) => (
              <option key={p} value={p}>
                {PACING_LABELS[p]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Wait until" hint="When a page counts as loaded after Go to.">
          <NativeSelect
            value={s.waitUntil}
            onChange={(e) => set('waitUntil', e.currentTarget.value as BrowserWaitUntil)}
          >
            {BrowserWaitUntil.options.map((w) => (
              <option key={w} value={w}>
                {WAIT_UNTIL_LABELS[w]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Action timeout (s)" hint="Empty: the server's default, 30 s.">
          <Input
            inputMode="decimal"
            className="w-32"
            value={s.timeoutS}
            onChange={(e) => set('timeoutS', e.currentTarget.value)}
          />
        </FormField>
      </div>
      <div className="grid gap-2">
        <Check
          label="Allow service workers"
          hint="Blocked by default, so every request reaches the network and is recorded."
          checked={s.serviceWorkers === 'allow'}
          onChange={(on) => set('serviceWorkers', on ? 'allow' : 'block')}
        />
        <Check
          label="Keep going after a failed action"
          hint="Later actions still run; the step still fails."
          checked={s.continueOnActionFailure}
          onChange={(on) => set('continueOnActionFailure', on)}
        />
        <Check
          label="Record network calls"
          checked={s.recordNetwork}
          onChange={(on) => set('recordNetwork', on)}
        />
        <Check
          label="Highlight each element before acting on it"
          checked={s.highlightActions}
          onChange={(on) => set('highlightActions', on)}
        />
        <Check
          label="Take a screenshot when the step passes"
          checked={s.captureScreenshotOnSuccess}
          onChange={(on) => set('captureScreenshotOnSuccess', on)}
        />
        <Check
          label="Take a screenshot after every action"
          hint="Screenshots are pictures, so Runvey can't hide a secret shown on the page. Password fields show as dots."
          checked={s.captureActionScreenshots}
          onChange={(on) => set('captureActionScreenshots', on)}
        />
      </div>
      <p className="text-xs text-muted-text">
        Browser steps in a run share one window, so a sign-in carries over to the next one.
      </p>
    </div>
  );
}
