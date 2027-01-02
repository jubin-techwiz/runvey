// Limits on what one prompt carries (spec §5.2): 16 KB per body, 24 KB per snapshot, 200 log lines.
export const BODY_BYTES = 16 * 1024;
export const SNAPSHOT_BYTES = 24 * 1024;
export const LOG_LINES = 200;

// The text cut to capBytes of UTF-8, with a marker saying how much was left out.
export function bound(text: string, capBytes: number): string {
  const bytes = Buffer.byteLength(text);
  if (bytes <= capBytes) return text;
  const kept = Buffer.from(text)
    .subarray(0, capBytes)
    .toString('utf8')
    .replace(/\uFFFD+$/, '');
  return `${kept}…[truncated ${Math.max(1, Math.round((bytes - capBytes) / 1024))} KB]`;
}

// The last maxLines lines (where failures are), with a marker for the earlier ones.
export function boundLines(text: string, maxLines: number): string {
  const lines = text.split('\n');
  if (lines.length <= maxLines) return text;
  return [`…[${lines.length - maxLines} earlier lines]`, ...lines.slice(-maxLines)].join('\n');
}
