import { lazy, Suspense } from 'react';
import { Skeleton } from '@/ui/skeleton.tsx';

const MonacoViewer = lazy(() => import('./MonacoViewer.tsx'));

function languageOf(contentType: string | undefined): string {
  const type = (contentType ?? '').toLowerCase();
  if (type.includes('json')) return 'json';
  if (type.includes('html')) return 'html';
  if (type.includes('xml')) return 'xml';
  return 'plaintext';
}

// JSON is shown indented; anything else as it came.
function pretty(body: string, language: string): string {
  if (language !== 'json') return body;
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

export function ResponseViewer({ body, contentType }: { body: string; contentType?: string }) {
  const language = languageOf(contentType);
  return (
    <div className="h-96 overflow-hidden rounded-md border border-border">
      <Suspense fallback={<Skeleton className="h-full w-full" />}>
        <MonacoViewer value={pretty(body, language)} language={language} label="Response body" />
      </Suspense>
    </div>
  );
}
