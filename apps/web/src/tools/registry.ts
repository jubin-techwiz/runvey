import type { ComponentType } from 'react';

// What a tool gets: its name, and an optional seed from where it was opened (a request for
// snippets, text for Diff, an expression for Cron Studio). Tools store nothing.
export type ToolProps = { name: string; seed?: unknown };
export type Tool = {
  id: string;
  name: string;
  description: string;
  // The tool's code, loaded when it is first opened.
  load: () => Promise<{ default: ComponentType<ToolProps> }>;
};

export const TOOLS: readonly Tool[] = [
  {
    id: 'diff-studio',
    name: 'Diff Studio',
    description: 'Compare text, code or JSON, and repair broken JSON.',
    load: () => import('./diff/DiffTool.tsx'),
  },
  {
    id: 'cron-studio',
    name: 'Cron Studio',
    description: 'Build, explain and preview cron expressions.',
    load: () => import('./cron/CronTool.tsx'),
  },
  {
    id: 'base64',
    name: 'Base64 Encoder / Decoder',
    description: 'Encode and decode Base64 text and files.',
    load: () => import('./base64/Base64Tool.tsx'),
  },
  {
    id: 'code-snippet-generator',
    name: 'Code Snippet Generator',
    description: 'Turn a request into code for curl, JavaScript, Python and more.',
    load: () => import('./snippets/SnippetTool.tsx'),
  },
  {
    id: 'content-rewriter',
    name: 'Content Rewriter',
    description: 'Rewrite text in a different tone or length.',
    load: () => import('./rewrite/RewriteTool.tsx'),
  },
  {
    id: 'document-converter',
    name: 'Document Converter',
    description: 'Convert Markdown or HTML to PDF or HTML.',
    load: () => import('./docs/DocumentTool.tsx'),
  },
  {
    id: 'html-ftl-viewer',
    name: 'HTML/FTL Viewer',
    description: 'Preview HTML and FreeMarker email templates.',
    load: () => import('./ftl/FtlTool.tsx'),
  },
];

export function findTool(id: string): Tool | undefined {
  return TOOLS.find((t) => t.id === id);
}
