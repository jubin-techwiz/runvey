import { displayUrl, type RequestDraft } from '@/requests/request-draft.ts';
import type { SnippetRequest } from './templates.ts';

// Encode a query part, leaving {{variables}} as written: snippets never hold resolved values.
const encodeKeepingVariables = (s: string) =>
  s
    .split(/(\{\{[^{}]*\}\})/)
    .map((part, i) => (i % 2 === 1 ? part : encodeURIComponent(part)))
    .join('');

const hasBody = (method: string) => method !== 'GET' && method !== 'HEAD';

// The request as a snippet shows it: path parameters filled, joined to the base URL, the query
// added, named headers and a text body. Form bodies (files) aren't carried.
export function snippetFromDraft(
  d: RequestDraft,
  baseUrl: string | null | undefined,
): SnippetRequest {
  const query = d.query
    .filter((q) => q.name.trim())
    .map((q) => `${encodeKeepingVariables(q.name.trim())}=${encodeKeepingVariables(q.value)}`)
    .join('&');
  const url = displayUrl(d, baseUrl);
  return {
    method: d.method,
    url: query ? `${url}${url.includes('?') ? '&' : '?'}${query}` : url,
    headers: d.headers.filter((h) => h.name.trim()).map((h) => [h.name.trim(), h.value]),
    body: d.bodyMode === 'text' && d.body && hasBody(d.method) ? d.body : null,
  };
}
