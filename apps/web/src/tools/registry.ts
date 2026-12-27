export type Tool = { id: string; name: string; description: string };

export const TOOLS: readonly Tool[] = [
  {
    id: 'diff-studio',
    name: 'Diff Studio',
    description: 'Compare text, code or JSON, and repair broken JSON.',
  },
  {
    id: 'cron-studio',
    name: 'Cron Studio',
    description: 'Build, explain and preview cron expressions.',
  },
  {
    id: 'base64',
    name: 'Base64 Encoder / Decoder',
    description: 'Encode and decode Base64 text and files.',
  },
  {
    id: 'code-snippet-generator',
    name: 'Code Snippet Generator',
    description: 'Turn a request into code for curl, JavaScript, Python and more.',
  },
  {
    id: 'content-rewriter',
    name: 'Content Rewriter',
    description: 'Rewrite text in a different tone or length.',
  },
  {
    id: 'document-converter',
    name: 'Document Converter',
    description: 'Convert Markdown or HTML to PDF or HTML.',
  },
  {
    id: 'html-ftl-viewer',
    name: 'HTML/FTL Viewer',
    description: 'Preview HTML and FreeMarker email templates.',
  },
];

export function findTool(id: string): Tool | undefined {
  return TOOLS.find((t) => t.id === id);
}
