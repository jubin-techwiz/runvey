import type http from 'node:http';

// POST /upload: answers what a multipart request carried, as the server saw it.
export type UploadEcho = {
  fields: Record<string, string>;
  files: Array<{ field: string; filename: string; contentType: string; size: number }>;
  // The raw Content-Disposition lines, to check how names were written.
  dispositions: string[];
};

export async function echoUpload(req: http.IncomingMessage, res: http.ServerResponse) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks);
  let form: FormData;
  try {
    form = await new Response(raw, {
      headers: { 'content-type': req.headers['content-type'] ?? '' },
    }).formData();
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain' }).end('not multipart');
    return;
  }
  const out: UploadEcho = { fields: {}, files: [], dispositions: [] };
  form.forEach((value, name) => {
    if (typeof value === 'string') out.fields[name] = value;
    else
      out.files.push({
        field: name,
        filename: value.name,
        contentType: value.type,
        size: value.size,
      });
  });
  out.dispositions = raw
    .toString('latin1')
    .split('\r\n')
    .filter((l) => /^content-disposition:/i.test(l));
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
}
