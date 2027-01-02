import { useMemo, useState } from 'react';
import { FormField } from '@/components/FormField.tsx';
import { Textarea } from '@/ui/textarea.tsx';
import { LocalNote } from '../parts.tsx';
import { PreviewFrame } from '../preview.tsx';
import type { ToolProps } from '../registry.ts';
import { renderFtl } from './ftl.ts';

const SAMPLE_TEMPLATE = `<h1>Hello \${user.name!"there"}</h1>
<#if items?length gt 0>
<ul>
<#list items as item>
  <li>\${item.name}: \${item.qty}</li>
</#list>
</ul>
<#else>
<p>Your basket is empty.</p>
</#if>`;
const SAMPLE_DATA = `{
  "user": { "name": "Ada" },
  "items": [{ "name": "Tee", "qty": 2 }]
}`;

export default function FtlTool(_: ToolProps) {
  const [template, setTemplate] = useState(SAMPLE_TEMPLATE);
  const [data, setData] = useState(SAMPLE_DATA);

  const parsed = useMemo((): { ok: true; value: unknown } | { ok: false; message: string } => {
    if (!data.trim()) return { ok: true, value: {} };
    try {
      return { ok: true, value: JSON.parse(data) };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'unreadable' };
    }
  }, [data]);
  const result = useMemo(
    () => renderFtl(template, parsed.ok ? parsed.value : {}),
    [template, parsed],
  );

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 md:grid-cols-[3fr_2fr]">
        <FormField label="Template" hint="HTML with FreeMarker: ${…}, <#if>, <#list>, <#assign>.">
          <Textarea
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            rows={14}
            className="font-mono"
            spellCheck={false}
          />
        </FormField>
        <FormField
          label="Data (JSON)"
          error={parsed.ok ? undefined : `Data isn't valid JSON: ${parsed.message}`}
        >
          <Textarea
            value={data}
            onChange={(e) => setData(e.target.value)}
            rows={14}
            className="font-mono"
            spellCheck={false}
          />
        </FormField>
      </div>
      {result.warnings.length > 0 ? (
        <section aria-labelledby="ftl-warnings" className="grid gap-1">
          <h3 id="ftl-warnings" className="text-sm font-medium">
            Warnings
          </h3>
          <ul aria-labelledby="ftl-warnings" className="grid gap-0.5 text-sm text-warning">
            {result.warnings.map((w) => (
              <li key={`${w.line}:${w.message}`}>{`Line ${w.line}: ${w.message}`}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <PreviewFrame
        html={result.html}
        note="Scripts don't run in the preview, and remote images and styles are blocked."
      />
      <LocalNote />
    </div>
  );
}
