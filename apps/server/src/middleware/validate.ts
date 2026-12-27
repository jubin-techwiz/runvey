import type { z } from 'zod';
import { badRequest } from '../errors.ts';

// Parses a request body against its contract schema, or throws 400 with the first problem.
export function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue?.path.join('.');
  const message = issue?.message ?? 'Request body is not valid';
  throw badRequest(field && issue?.code !== 'custom' ? `${field}: ${message}` : message);
}
