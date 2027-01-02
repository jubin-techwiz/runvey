import { useId, useMemo, useState } from 'react';
import { cn } from '@/lib/utils.ts';
import { Input } from '@/ui/input.tsx';

// Every IANA zone the browser knows; UTC is listed even where the engine leaves it out.
export const TIME_ZONES: readonly string[] = (() => {
  const zones = Intl.supportedValuesOf('timeZone');
  return zones.includes('UTC') ? zones : ['UTC', ...zones];
})();

export const browserTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

export const isTimeZone = (zone: string): boolean => TIME_ZONES.includes(zone);

const MAX_SHOWN = 50;

// A text box that filters the zone list (the ARIA 1.2 combobox pattern, list autocomplete):
// type part of a name ("Tokyo"), then pick with the mouse or the arrow keys and Enter.
export function TimezoneCombobox({
  id,
  value,
  onChange,
  disabled,
  ...aria
}: {
  id?: string;
  value: string;
  onChange: (zone: string) => void;
  disabled?: boolean;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const matches = useMemo(() => {
    const needle = value.trim().toLowerCase().replaceAll(' ', '_');
    const all =
      needle && !isTimeZone(value)
        ? TIME_ZONES.filter((z) => z.toLowerCase().includes(needle))
        : TIME_ZONES;
    return all.slice(0, MAX_SHOWN);
  }, [value]);
  const shown = open && matches.length > 0;

  const pick = (zone: string) => {
    onChange(zone);
    setOpen(false);
  };

  return (
    <div className="relative">
      <Input
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={listId}
        {...(shown ? { 'aria-activedescendant': `${listId}-${active}` } : {})}
        autoComplete="off"
        spellCheck={false}
        value={value}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, matches.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter' && shown) {
            e.preventDefault();
            const zone = matches[active];
            if (zone) pick(zone);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        {...aria}
      />
      <div
        id={listId}
        role="listbox"
        aria-label="Time zones"
        hidden={!shown}
        className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-border bg-surface-raised py-1 text-sm shadow-md"
      >
        {shown
          ? matches.map((zone, i) => (
              <div
                key={zone}
                id={`${listId}-${i}`}
                role="option"
                tabIndex={-1}
                aria-selected={zone === value}
                // mousedown, not click: the input's blur would close the list first.
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(zone);
                }}
                className={cn(
                  'cursor-pointer px-3 py-1.5 text-text',
                  i === active && 'bg-surface-hover',
                )}
              >
                {zone}
              </div>
            ))
          : null}
      </div>
    </div>
  );
}
