// A single-line cURL command for a request as it was sent. Mask the request before calling this
// when the command will be stored or shown.

const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

export function toCurl(request: {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string | undefined;
}): string {
  const parts = ['curl', '-X', request.method, quote(request.url)];
  for (const [name, value] of Object.entries(request.headers)) {
    parts.push('-H', quote(`${name}: ${value}`));
  }
  if (request.body !== undefined) parts.push('--data-raw', quote(request.body));
  return parts.join(' ');
}
