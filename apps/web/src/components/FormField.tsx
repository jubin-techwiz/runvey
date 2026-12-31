import { type ComponentProps, cloneElement, type ReactElement, useId } from 'react';
import { Label } from '@/ui/label.tsx';

type ControlProps = {
  id?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
};

// A labelled form control with an optional hint and its error, wired for screen readers:
// an error takes the hint's place, is announced with the field and marks it invalid.
export function FormField({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  children: ReactElement<ControlProps>;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = error ? errorId : hint ? hintId : '';
  return (
    // min-w-0: as a grid item, a select's longest option would otherwise widen its column.
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {cloneElement(children, {
        id,
        'aria-invalid': error ? true : undefined,
        ...(describedBy ? { 'aria-describedby': describedBy } : {}),
      } as ControlProps)}
      {hint && !error ? (
        <p id={hintId} className="text-xs text-muted-text">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

// A problem with the whole form (wrong password, expired link), announced when it appears.
export function FormAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-text"
    >
      {message}
    </p>
  );
}

// A checkbox with its label and a longer note; the note is its description, not its name.
export function CheckboxField({
  id,
  label,
  note,
  ...input
}: { id: string; label: string; note: string } & Omit<ComponentProps<'input'>, 'type' | 'id'>) {
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        aria-describedby={`${id}-note`}
        className="mt-0.5 size-4 accent-primary"
        {...input}
      />
      <div className="grid gap-0.5">
        <label htmlFor={id} className="text-sm font-medium text-text">
          {label}
        </label>
        <p id={`${id}-note`} className="text-sm text-muted-text">
          {note}
        </p>
      </div>
    </div>
  );
}
