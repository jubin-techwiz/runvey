import { useState } from 'react';
import { Segmented } from './parts.tsx';

// A page shown in a sandboxed iframe: no scripts (sandbox=""), no same-origin, and a Content
// Security Policy placed before anything else in the document, so nothing in it loads from
// anywhere. Images must be data: URIs.
export const PREVIEW_CSP =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">';

export function previewDocument(html: string): string {
  // Right after a doctype, if there is one, so the page keeps its standards mode; otherwise first.
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  return doctype
    ? `${doctype[0].trim()}${PREVIEW_CSP}${html.slice(doctype[0].length)}`
    : `${PREVIEW_CSP}${html}`;
}

type Width = 'desktop' | 'tablet' | 'phone';
const WIDTHS = ['desktop', 'tablet', 'phone'] as const;
const WIDTH_LABELS: Record<Width, string> = {
  desktop: 'Desktop',
  tablet: 'Tablet',
  phone: 'Phone',
};
const PIXELS: Record<Width, number> = { desktop: 1024, tablet: 768, phone: 375 };

export function PreviewFrame({ html, note }: { html: string; note?: string }) {
  const [width, setWidth] = useState<Width>('desktop');
  return (
    <section aria-label="Preview" className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Preview</h3>
        <Segmented
          legend="Preview width"
          value={width}
          options={WIDTHS}
          labels={WIDTH_LABELS}
          onChange={setWidth}
        />
      </div>
      <section
        aria-label="Preview frame, scrolls sideways"
        // A keyboard can scroll a wide preview sideways (WCAG 2.1.1).
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must take focus
        tabIndex={0}
        className="overflow-x-auto rounded-md border border-border bg-surface p-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <iframe
          title="Preview"
          sandbox=""
          srcDoc={previewDocument(html)}
          style={{ width: `${PIXELS[width]}px` }}
          className="mx-auto block h-[32rem] max-w-none rounded-sm bg-background"
        />
      </section>
      {note ? <p className="text-xs text-muted-text">{note}</p> : null}
    </section>
  );
}
