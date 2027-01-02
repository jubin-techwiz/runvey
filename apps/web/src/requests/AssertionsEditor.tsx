import type { Assertion } from '@runvey/contracts';
import { Plus, Trash2 } from 'lucide-react';
import {
  SuggestAssertions,
  type SuggestAssertionsProps,
} from '@/ai/proposals/SuggestAssertions.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';

// An assertion as the editor holds it: expected is text until it is saved.
export type AssertionDraft = {
  type: Assertion['type'];
  op: string;
  jsonPath: string;
  expected: string;
};

const OPS: Record<Assertion['type'], { value: string; label: string }[]> = {
  status: [
    { value: 'equals', label: 'equals' },
    { value: 'notEquals', label: 'does not equal' },
  ],
  contains: [],
  jsonpath: [
    { value: 'exists', label: 'exists' },
    { value: 'equals', label: 'equals' },
    { value: 'notEquals', label: 'does not equal' },
    { value: 'matches', label: 'matches' },
  ],
};

export const NEW_ASSERTION: AssertionDraft = {
  type: 'status',
  op: 'equals',
  jsonPath: '',
  expected: '200',
};

export const draftFromAssertion = (a: Assertion): AssertionDraft => ({
  type: a.type,
  op: 'op' in a ? a.op : '',
  jsonPath: a.type === 'jsonpath' ? a.jsonPath : '',
  expected: a.expected === undefined ? '' : String(a.expected),
});

// The server checks the values (a status from 100 to 599, a JSONPath, an expected value).
export function assertionFromDraft(d: AssertionDraft): Assertion {
  if (d.type === 'status')
    return {
      type: 'status',
      op: d.op === 'notEquals' ? 'notEquals' : 'equals',
      expected: Number(d.expected),
    };
  if (d.type === 'contains') return { type: 'contains', expected: d.expected };
  const op = (OPS.jsonpath.some((o) => o.value === d.op) ? d.op : 'exists') as
    | 'exists'
    | 'equals'
    | 'notEquals'
    | 'matches';
  return {
    type: 'jsonpath',
    jsonPath: d.jsonPath,
    op,
    ...(op === 'exists' ? {} : { expected: d.expected }),
  };
}

// Switching the check keeps what still makes sense and resets the rest.
function retype(row: AssertionDraft, type: Assertion['type']): AssertionDraft {
  if (type === 'status') return { ...NEW_ASSERTION };
  if (type === 'contains') return { type, op: '', jsonPath: '', expected: '' };
  return { type, op: 'exists', jsonPath: row.jsonPath, expected: '' };
}

// Rows of check, JSONPath, operator and expected. All must pass.
export function AssertionsEditor({
  value,
  onChange,
  rowLabel = 'Assertion',
  addLabel = 'Add assertion',
  emptyText = 'No assertions: the test passes whenever the request gets an answer.',
  suggest,
}: {
  value: AssertionDraft[];
  onChange: (next: AssertionDraft[]) => void;
  // "Suggest assertions" with AI, from the step's last real response.
  suggest?: SuggestAssertionsProps | undefined;
  // Names each row's controls ("Assertion 2 check"), so two editors on one page stay apart.
  rowLabel?: string;
  addLabel?: string;
  emptyText?: string;
}) {
  const set = (i: number, row: AssertionDraft) =>
    onChange(value.map((r, j) => (j === i ? row : r)));
  return (
    <div className="@container grid gap-2">
      {value.length === 0 ? (
        <p className="text-sm text-muted-text">{emptyText}</p>
      ) : (
        <div className="hidden grid-cols-[9rem_1fr_9rem_1fr_2.25rem] gap-2 text-xs text-muted-text @xl:grid">
          <span>Check</span>
          <span>JSONPath</span>
          <span>Operator</span>
          <span>Expected</span>
        </div>
      )}
      {value.map((row, i) => {
        const n = i + 1;
        const ops = OPS[row.type];
        const needsExpected = !(row.type === 'jsonpath' && row.op === 'exists');
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity besides position
            key={i}
            className="grid grid-cols-1 gap-2 @xl:grid-cols-[9rem_1fr_9rem_1fr_2.25rem]"
          >
            <NativeSelect
              aria-label={`${rowLabel} ${n} check`}
              value={row.type}
              onChange={(e) => set(i, retype(row, e.currentTarget.value as Assertion['type']))}
            >
              <option value="status">Status</option>
              <option value="jsonpath">JSONPath</option>
              <option value="contains">Body contains</option>
            </NativeSelect>
            {row.type === 'jsonpath' ? (
              <Input
                aria-label={`${rowLabel} ${n} JSONPath`}
                className="font-mono"
                spellCheck={false}
                placeholder="$.status"
                value={row.jsonPath}
                onChange={(e) => set(i, { ...row, jsonPath: e.currentTarget.value })}
              />
            ) : (
              <span className="hidden items-center text-sm text-muted-text @xl:flex">
                {row.type === 'contains' ? 'Response body' : '—'}
              </span>
            )}
            {ops.length > 0 ? (
              <NativeSelect
                aria-label={`${rowLabel} ${n} operator`}
                value={row.op}
                onChange={(e) => set(i, { ...row, op: e.currentTarget.value })}
              >
                {ops.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            ) : (
              <span className="flex items-center text-sm text-muted-text">contains</span>
            )}
            {needsExpected ? (
              <Input
                aria-label={`${rowLabel} ${n} expected`}
                className="font-mono"
                spellCheck={false}
                inputMode={row.type === 'status' ? 'numeric' : undefined}
                value={row.expected}
                onChange={(e) => set(i, { ...row, expected: e.currentTarget.value })}
              />
            ) : (
              <span className="hidden items-center text-sm text-muted-text @xl:flex">—</span>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove ${rowLabel.toLowerCase()} ${n}`}
              onClick={() => onChange(value.filter((_, j) => j !== i))}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        );
      })}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...value, { ...NEW_ASSERTION }])}
        >
          <Plus aria-hidden="true" />
          {addLabel}
        </Button>
      </div>
      {suggest ? (
        <SuggestAssertions
          {...suggest}
          onAdd={(added) => onChange([...value, ...added.map(draftFromAssertion)])}
        />
      ) : null}
    </div>
  );
}
