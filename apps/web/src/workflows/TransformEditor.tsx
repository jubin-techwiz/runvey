import type { TransformOperation } from '@runvey/contracts';
import { Plus, Trash2 } from 'lucide-react';
import { FormField } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { TRANSFORM_LABELS } from './step-draft.ts';

const START: Record<TransformOperation['op'], TransformOperation> = {
  'jwt-decode': { op: 'jwt-decode', input: '{{token}}' },
  'json-parse': { op: 'json-parse', input: '{{body}}' },
  'set-variable': { op: 'set-variable', variables: [{ name: '', value: '' }] },
  'js-expr': { op: 'js-expr', expression: 'vars.total * 2' },
};

// What a transform step does with the variables so far; no request is sent.
export function TransformEditor({
  value,
  onChange,
}: {
  value: TransformOperation;
  onChange: (next: TransformOperation) => void;
}) {
  return (
    <div className="grid gap-3">
      <FormField label="Operation">
        <NativeSelect
          value={value.op}
          onChange={(e) => onChange(START[e.currentTarget.value as TransformOperation['op']])}
        >
          {(Object.keys(TRANSFORM_LABELS) as TransformOperation['op'][]).map((op) => (
            <option key={op} value={op}>
              {TRANSFORM_LABELS[op]}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      {value.op === 'jwt-decode' || value.op === 'json-parse' ? (
        <FormField
          label="Input"
          hint={
            value.op === 'jwt-decode'
              ? 'A token, usually a {{variable}}. Its claims become the result.'
              : 'JSON text, usually a {{variable}}. Extracts read from the parsed value.'
          }
        >
          <Input
            className="font-mono"
            spellCheck={false}
            value={value.input}
            onChange={(e) => onChange({ ...value, input: e.currentTarget.value })}
          />
        </FormField>
      ) : null}
      {value.op === 'js-expr' ? (
        <FormField
          label="Expression"
          hint="Runs in a sandbox. The variables so far are there by name and in vars. An object's keys become variables; any other value is saved as {{result}}."
        >
          <Textarea
            rows={4}
            className="font-mono text-xs"
            spellCheck={false}
            value={value.expression}
            onChange={(e) => onChange({ ...value, expression: e.currentTarget.value })}
          />
        </FormField>
      ) : null}
      {value.op === 'set-variable' ? (
        <div className="grid gap-2">
          {value.variables.map((v, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity besides position
            <div key={i} className="flex gap-2">
              <Input
                aria-label={`Variable ${i + 1} name`}
                className="font-mono"
                value={v.name}
                onChange={(e) =>
                  onChange({
                    ...value,
                    variables: value.variables.map((x, j) =>
                      j === i ? { ...x, name: e.currentTarget.value } : x,
                    ),
                  })
                }
              />
              <Input
                aria-label={`Variable ${i + 1} value`}
                className="font-mono"
                value={v.value}
                onChange={(e) =>
                  onChange({
                    ...value,
                    variables: value.variables.map((x, j) =>
                      j === i ? { ...x, value: e.currentTarget.value } : x,
                    ),
                  })
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove variable ${i + 1}`}
                disabled={value.variables.length === 1}
                onClick={() =>
                  onChange({ ...value, variables: value.variables.filter((_, j) => j !== i) })
                }
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </div>
          ))}
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                onChange({ ...value, variables: [...value.variables, { name: '', value: '' }] })
              }
            >
              <Plus aria-hidden="true" />
              Add variable
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
