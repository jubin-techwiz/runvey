import { useState } from 'react';
import { cn } from '@/lib/utils.ts';
import { Button } from '@/ui/button.tsx';

// Small pieces the tools share.

// A set of mutually exclusive buttons (Encode / Decode, a language) with a group name.
export function Segmented<T extends string>({
  legend,
  value,
  options,
  labels,
  onChange,
}: {
  legend: string;
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="flex flex-wrap gap-0.5 rounded-md border border-border p-0.5">
      <legend className="sr-only">{legend}</legend>
      {options.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={value === o}
          onClick={() => onChange(o)}
          className={cn(
            'min-h-6 rounded-sm px-2.5 py-1 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
            value === o ? 'bg-surface-hover text-text' : 'text-muted-text hover:text-text',
          )}
        >
          {labels[o]}
        </button>
      ))}
    </fieldset>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={text === ''}
      onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
      onBlur={() => setCopied(false)}
    >
      {copied ? 'Copied' : label}
    </Button>
  );
}

// Save bytes or text as a file, in the browser.
export function download(name: string, data: Uint8Array | string, type: string) {
  const blob = new Blob([data as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export const LOCAL_NOTE = 'Runs in your browser. Nothing you type is sent or saved.';

export function LocalNote() {
  return <p className="text-xs text-muted-text">{LOCAL_NOTE}</p>;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} ${n === 1 ? 'byte' : 'bytes'}`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
