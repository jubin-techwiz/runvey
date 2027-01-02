import type { ApiDefinition } from '@runvey/contracts';
import { requestBodyText } from '@runvey/contracts';
import { EMPTY_FORM, type RequestDraft } from '@/requests/request-draft.ts';

// The spec's example body, or a sample built from its schema.
const exampleBody = (e: ApiDefinition | null) => requestBodyText(e?.requestBody) ?? '';

const exampleText = (v: unknown) =>
  v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v);

// An endpoint's request, with its examples filled in (Try, and "Copy as code").
export const endpointDraft = (e: ApiDefinition | null): RequestDraft => ({
  method: e?.method ?? 'GET',
  url: e?.path ?? '',
  pathParams: Object.fromEntries(
    (e?.parameters ?? [])
      .filter((p) => p.in === 'path')
      .map((p) => [p.name, exampleText(p.example)]),
  ),
  query: (e?.parameters ?? [])
    .filter((p) => p.in === 'query' && p.required)
    .map((p) => ({ name: p.name, value: exampleText(p.example) })),
  headers: [],
  bodyMode: exampleBody(e) ? 'text' : 'none',
  body: exampleBody(e),
  form: EMPTY_FORM,
});
