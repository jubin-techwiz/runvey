import { type KeyboardEvent, type ReactNode, type Ref, useId } from 'react';
import { Button } from '@/ui/button.tsx';
import { Label } from '@/ui/label.tsx';
import { Textarea } from '@/ui/textarea.tsx';

// The box to ask in: Enter sends, Shift+Enter adds a line, Stop while a reply streams.
export function Composer({
  value,
  onChange,
  onSubmit,
  disabled,
  streaming,
  onStop,
  label,
  placeholder,
  hint,
  submitLabel = 'Send',
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  // The send button is off (nothing typed).
  disabled: boolean;
  streaming: boolean;
  onStop: () => void;
  label: string;
  placeholder: string;
  hint?: ReactNode;
  submitLabel?: string;
  inputRef?: Ref<HTMLTextAreaElement>;
}) {
  const inputId = useId();
  const hintId = useId();
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onSubmit();
    }
  };
  return (
    <form
      className="grid gap-2 border-t border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <Label htmlFor={inputId} className="sr-only">
        {label}
      </Label>
      <Textarea
        ref={inputRef}
        id={inputId}
        rows={3}
        value={value}
        readOnly={streaming}
        {...(hint ? { 'aria-describedby': hintId } : {})}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="flex items-center gap-2">
        <span id={hintId} className="flex-1 text-xs text-muted-text">
          {hint}
        </span>
        {streaming ? (
          <Button type="button" variant="outline" onClick={onStop}>
            Stop
          </Button>
        ) : (
          <Button type="submit" disabled={disabled}>
            {submitLabel}
          </Button>
        )}
      </div>
    </form>
  );
}
