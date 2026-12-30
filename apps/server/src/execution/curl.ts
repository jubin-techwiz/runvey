// A single-line cURL command for a request as it was sent. Mask the request before calling this
// when the command will be stored or shown.

const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

export function toCurl(request: {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string | undefined;
  // A multipart form: sent with -F, which sets Content-Type (and its boundary) itself.
  form?:
    | {
        fields: { name: string; value: string }[];
        files: { field: string; filename: string }[];
      }
    | undefined;
}): string {
  const { form } = request;
  const parts = ['curl', '-X', request.method, quote(request.url)];
  for (const [name, value] of Object.entries(request.headers)) {
    if (form && name.toLowerCase() === 'content-type') continue;
    parts.push('-H', quote(`${name}: ${value}`));
  }
  if (form) {
    for (const f of form.fields) parts.push('-F', quote(`${f.name}=${f.value}`));
    for (const f of form.files) parts.push('-F', quote(`${f.field}=@${f.filename}`));
  } else if (request.body !== undefined) parts.push('--data-raw', quote(request.body));
  return parts.join(' ');
}
