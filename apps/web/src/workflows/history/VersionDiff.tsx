import * as monaco from 'monaco-editor/editor/editor.api.js';
import { useEffect, useRef } from 'react';
import { useTheme } from '@/theme/ThemeProvider.tsx';

import '@/apis/monaco-setup.ts';

// Two versions side by side, read-only, with Monaco's diff editor. Loaded on demand, like
// apis/MonacoViewer.tsx.
export default function VersionDiff({
  original,
  modified,
  originalLabel,
  modifiedLabel,
}: {
  original: string;
  modified: string;
  originalLabel: string;
  modifiedLabel: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const { resolved } = useTheme();

  useEffect(() => {
    if (!host.current) return;
    const instance = monaco.editor.createDiffEditor(host.current, {
      readOnly: true,
      originalEditable: false,
      domReadOnly: true,
      automaticLayout: true,
      renderSideBySide: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontFamily: "'JetBrains Mono Variable', ui-monospace, monospace",
      fontSize: 13,
      renderLineHighlight: 'none',
    });
    // Monaco 0.58's diff editor sets originalAriaLabel and modifiedAriaLabel, then its own
    // options watcher clears both to '' straight away, leaving screen readers two unnamed text
    // boxes. Naming each side's editor after creation sticks.
    instance.getOriginalEditor().updateOptions({ ariaLabel: originalLabel });
    instance.getModifiedEditor().updateOptions({ ariaLabel: modifiedLabel });
    editor.current = instance;
    return () => {
      const model = instance.getModel();
      instance.dispose();
      model?.original.dispose();
      model?.modified.dispose();
      editor.current = null;
    };
  }, [originalLabel, modifiedLabel]);

  useEffect(() => {
    const instance = editor.current;
    if (!instance) return;
    const old = instance.getModel();
    instance.setModel({
      original: monaco.editor.createModel(original, 'json'),
      modified: monaco.editor.createModel(modified, 'json'),
    });
    old?.original.dispose();
    old?.modified.dispose();
  }, [original, modified]);

  useEffect(() => {
    monaco.editor.setTheme(resolved === 'dark' ? 'vs-dark' : 'vs');
  }, [resolved]);

  return <div ref={host} className="h-[32rem] w-full" />;
}
