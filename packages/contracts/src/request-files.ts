import { z } from 'zod';

const Id = z.string().min(1).max(64);

// A request's form: text fields and uploaded files, sent as multipart/form-data. Files are
// uploaded first (POST /request-files) and referred to by id.
export const FormField = z
  .object({ name: z.string().min(1).max(256), value: z.string().max(8192) })
  .meta({ id: 'FormField' });
export type FormField = z.infer<typeof FormField>;

export const FormFile = z
  .object({
    // The form field the file goes in.
    field: z.string().min(1).max(256),
    fileId: Id,
    filename: z.string().min(1).max(255),
    contentType: z.string().min(1).max(255),
    sizeBytes: z.number().int().nonnegative(),
  })
  .meta({ id: 'FormFile' });
export type FormFile = z.infer<typeof FormFile>;

export const RequestForm = z
  .object({
    fields: z.array(FormField).max(100).default([]),
    files: z.array(FormFile).max(10, 'Use at most 10 files.').default([]),
  })
  .meta({ id: 'RequestForm' });
export type RequestForm = z.infer<typeof RequestForm>;

// An uploaded file. Its bytes are kept outside the database; one nothing refers to is deleted a
// day after it was uploaded.
export const RequestFile = z
  .object({
    id: z.string(),
    filename: z.string(),
    contentType: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'RequestFile' });
export type RequestFile = z.infer<typeof RequestFile>;

export const UploadRequestFileQuery = z
  .object({ filename: z.string().min(1, 'Give the file a name.').max(255) })
  .meta({ id: 'UploadRequestFileQuery' });
export type UploadRequestFileQuery = z.infer<typeof UploadRequestFileQuery>;
