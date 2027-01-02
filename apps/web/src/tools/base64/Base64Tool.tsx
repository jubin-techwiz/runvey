import { useEffect, useId, useMemo, useState } from 'react';
import { CheckboxField, FormField } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { NativeSelect } from '@/ui/native-select.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { CopyButton, download, formatBytes, LocalNote, Segmented } from '../parts.tsx';
import type { ToolProps } from '../registry.ts';
import {
  type Alphabet,
  bytesToText,
  decode,
  type EncodeOptions,
  encode,
  parseDataUri,
  textToBytes,
} from './codec.ts';

type Direction = 'encode' | 'decode';
const DIRECTIONS = ['encode', 'decode'] as const;
const DIRECTION_LABELS: Record<Direction, string> = { encode: 'Encode', decode: 'Decode' };

// Files over this are refused: the page would stall encoding them.
const MAX_FILE = 20 * 1024 * 1024;

// Images are recognised by their first bytes, never by what the input claims.
const IMAGE_SIGNATURES: [string, number[]][] = [
  ['image/png', [0x89, 0x50, 0x4e, 0x47]],
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/gif', [0x47, 0x49, 0x46, 0x38]],
  ['image/webp', [0x52, 0x49, 0x46, 0x46]],
];
function imageType(bytes: Uint8Array): string | null {
  for (const [type, sig] of IMAGE_SIGNATURES) if (sig.every((b, i) => bytes[i] === b)) return type;
  return null;
}

function hexPreview(bytes: Uint8Array): string {
  const shown = Array.from(bytes.subarray(0, 64), (b) => b.toString(16).padStart(2, '0'));
  const lines: string[] = [];
  for (let i = 0; i < shown.length; i += 16) lines.push(shown.slice(i, i + 16).join(' '));
  return lines.join('\n') + (bytes.length > 64 ? '\n…' : '');
}

function ImagePreview({ bytes, type }: { bytes: Uint8Array; type: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (typeof URL.createObjectURL !== 'function') return;
    const u = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [bytes, type]);
  return url ? (
    <img src={url} alt="Decoded" className="max-h-64 max-w-full rounded-md border border-border" />
  ) : null;
}

export default function Base64Tool(_: ToolProps) {
  const [direction, setDirection] = useState<Direction>('encode');
  const [text, setText] = useState('');
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [options, setOptions] = useState<EncodeOptions>({
    alphabet: 'standard',
    padding: true,
    wrap: 0,
  });
  const paddingId = useId();

  const encoded = useMemo(() => {
    if (direction !== 'encode') return '';
    const bytes = file?.bytes ?? textToBytes(text);
    return bytes.length ? encode(bytes, options) : '';
  }, [direction, file, text, options]);

  const decoded = useMemo(() => {
    if (direction !== 'decode' || text.trim() === '') return null;
    const uri = parseDataUri(text.trim());
    const result = decode(uri ? uri.payload : text);
    return { result, mime: uri?.mime ?? null };
  }, [direction, text]);

  const switchTo = (d: Direction) => {
    setDirection(d);
    setFile(null);
    setFileError(null);
  };

  const chooseFile = async (f: File | undefined) => {
    setFileError(null);
    if (!f) return setFile(null);
    if (f.size > MAX_FILE) {
      setFile(null);
      return setFileError(`This file is ${formatBytes(f.size)}. Files up to 20 MB work here.`);
    }
    setFile({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  };

  const decodedBytes = decoded?.result.ok ? decoded.result.bytes : null;
  const decodedText = decodedBytes ? bytesToText(decodedBytes) : null;
  const image = decodedBytes ? imageType(decodedBytes) : null;

  // Swap: the output becomes the input, the other way round. Only for text.
  const swap =
    direction === 'encode'
      ? encoded && !file
        ? () => {
            setDirection('decode');
            setText(encoded);
          }
        : null
      : decodedText !== null
        ? () => {
            setDirection('encode');
            setText(decodedText);
          }
        : null;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          legend="Direction"
          value={direction}
          options={DIRECTIONS}
          labels={DIRECTION_LABELS}
          onChange={switchTo}
        />
        {swap ? (
          <Button variant="ghost" size="sm" onClick={swap}>
            Swap
          </Button>
        ) : null}
      </div>

      {direction === 'encode' ? (
        <>
          <FormField label="Text">
            <Textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setFile(null);
              }}
              rows={6}
              className="font-mono"
              disabled={file !== null}
            />
          </FormField>
          <FormField
            label="Or encode a file"
            hint={file ? `${file.name}, ${formatBytes(file.bytes.length)}` : 'Up to 20 MB.'}
            error={fileError ?? undefined}
          >
            <input
              type="file"
              className="text-sm"
              onChange={(e) => void chooseFile(e.target.files?.[0])}
            />
          </FormField>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField label="Alphabet">
              <NativeSelect
                value={options.alphabet}
                onChange={(e) => setOptions({ ...options, alphabet: e.target.value as Alphabet })}
              >
                <option value="standard">Standard (+ /)</option>
                <option value="url">URL-safe (- _)</option>
              </NativeSelect>
            </FormField>
            <FormField label="Line wrap">
              <NativeSelect
                value={String(options.wrap)}
                onChange={(e) =>
                  setOptions({ ...options, wrap: Number(e.target.value) as EncodeOptions['wrap'] })
                }
              >
                <option value="0">No wrap</option>
                <option value="64">64 characters (PEM)</option>
                <option value="76">76 characters (MIME)</option>
              </NativeSelect>
            </FormField>
            <div className="self-end pb-1.5">
              <CheckboxField
                id={paddingId}
                label="Padding"
                note="End with = signs."
                checked={options.padding}
                onChange={(e) => setOptions({ ...options, padding: e.target.checked })}
              />
            </div>
          </div>
          <section aria-label="Base64" className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium">Base64</h3>
              <div className="flex gap-2">
                <CopyButton text={encoded} />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!encoded}
                  onClick={() => download('base64.txt', encoded, 'text/plain')}
                >
                  Download
                </Button>
              </div>
            </div>
            <pre className="max-h-72 overflow-auto rounded-md border border-border bg-surface p-3 font-mono text-xs break-all whitespace-pre-wrap">
              {encoded}
            </pre>
            <p className="text-xs text-muted-text">{`${encoded.length} characters`}</p>
          </section>
        </>
      ) : (
        <>
          <FormField
            label="Base64"
            hint="Line breaks are ignored. A data: URI works too."
            error={decoded && !decoded.result.ok ? decoded.result.message : undefined}
          >
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              className="font-mono"
            />
          </FormField>
          {decodedBytes ? (
            <section aria-label="Decoded" className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">
                  {decodedText !== null ? 'Text' : 'Binary data'}
                  <span className="ml-2 font-normal text-muted-text">
                    {formatBytes(decodedBytes.length)}
                  </span>
                </h3>
                <div className="flex gap-2">
                  {decodedText !== null ? <CopyButton text={decodedText} /> : null}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      download(
                        'decoded',
                        decodedBytes,
                        image ?? decoded?.mime ?? 'application/octet-stream',
                      )
                    }
                  >
                    Download
                  </Button>
                </div>
              </div>
              {image ? <ImagePreview bytes={decodedBytes} type={image} /> : null}
              <pre className="max-h-72 overflow-auto rounded-md border border-border bg-surface p-3 font-mono text-xs break-all whitespace-pre-wrap">
                {decodedText ?? hexPreview(decodedBytes)}
              </pre>
            </section>
          ) : null}
        </>
      )}
      <LocalNote />
    </div>
  );
}
