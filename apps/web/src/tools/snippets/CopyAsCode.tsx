import { Code } from 'lucide-react';
import { Button } from '@/ui/button.tsx';
import { useOpenTool } from '../tool-dialog-state.tsx';
import type { SnippetRequest } from './templates.ts';

// Opens the Code Snippet Generator filled with this request.
export function CopyAsCode({
  request,
  className,
}: {
  request: () => SnippetRequest;
  className?: string;
}) {
  const openTool = useOpenTool();
  return (
    <Button
      type="button"
      variant="outline"
      className={className}
      onClick={() => openTool('code-snippet-generator', request())}
    >
      <Code aria-hidden="true" />
      Copy as code
    </Button>
  );
}
