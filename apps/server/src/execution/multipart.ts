import type { RequestForm, RunStepRequest } from '@runvey/contracts';
import { HttpError } from '../errors.ts';
import { formatBytes } from '../security/guarded-http.ts';
import { safeFilename } from '../services/request-file-service.ts';

// Reads an uploaded file's bytes in the current workspace; undefined when it's gone.
export type RequestFileReader = { read(fileId: string): Promise<Buffer | undefined> };

export type Multipart = {
  body: Buffer;
  // multipart/form-data with its boundary.
  contentType: string;
  // What the step shows as the request body: each field as name=value and each file by name, type
  // and size. File bytes are never stored with a run.
  display: string;
  // The form as the step keeps it.
  shown: NonNullable<RunStepRequest['form']>;
};

export const missingFileMessage = (filename: string) => `File ${filename} is no longer available.`;

// Encodes a form whose field values are already filled in. A file that can't be read fails the
// request rather than sending an empty part.
export async function buildMultipart(
  form: RequestForm,
  files: RequestFileReader | undefined,
): Promise<Multipart> {
  const fd = new FormData();
  const lines: string[] = [];
  const shown: Multipart['shown'] = { fields: [], files: [] };
  for (const field of form.fields) {
    fd.append(field.name, field.value);
    lines.push(`${field.name}=${field.value}`);
    shown.fields.push({ name: field.name, value: field.value });
  }
  for (const file of form.files) {
    const filename = safeFilename(file.filename);
    const bytes = await files?.read(file.fileId);
    if (!bytes) throw new HttpError(400, 'VALIDATION_FAILED', missingFileMessage(filename));
    fd.append(file.field, new Blob([bytes], { type: file.contentType }), filename);
    lines.push(`${file.field}: ${filename} (${file.contentType}, ${formatBytes(bytes.length)})`);
    shown.files.push({
      field: file.field,
      filename,
      contentType: file.contentType,
      sizeBytes: bytes.length,
    });
  }
  const encoded = new Response(fd);
  return {
    body: Buffer.from(await encoded.arrayBuffer()),
    contentType: encoded.headers.get('content-type') ?? 'multipart/form-data',
    display: lines.join('\n'),
    shown,
  };
}
