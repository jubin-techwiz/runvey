import * as monaco from 'monaco-editor/editor/editor.api.js';
import { useEffect, useRef } from 'react';
import { useTheme } from '@/theme/ThemeProvider.tsx';

import '@/apis/monaco-setup.ts';

type Side = 'original' | 'modified';

// Monaco's diff editor with both sides editable (or read-only), kept in step with React state.
// Loaded on demand; models are disposed with the editor, as in workflows/history/VersionDiff.tsx.
export default function DiffEditor({
  original,
  modified,
  originalLabel,
  modifiedLabel,
  language,
  readOnly = false,
  onChange,
}: {
  original: string;
  modified: string;
  originalLabel: string;
  modifiedLabel: string;
  language: 'json' | 'plaintext';
  readOnly?: boolean;
  onChange?: (side: Side, text: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const changed = useRef(onChange);
  changed.current = onChange;
  // What a newly built editor starts with (it's rebuilt when the labels or read-only change).
  const latest = useRef({ original, modified, language });
  latest.current = { original, modified, language };
  // Set while this component writes a model, so the write isn't reported back as an edit.
  const writing = useRef(false);
  const { resolved } = useTheme();

  useEffect(() => {
    if (!host.current) return;
    const instance = monaco.editor.createDiffEditor(host.current, {
      readOnly,
      originalEditable: !readOnly,
      automaticLayout: true,
      renderSideBySide: true,
      useInlineViewWhenSpaceIsLimited: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontFamily: "'JetBrains Mono Variable', ui-monospace, monospace",
      fontSize: 13,
      renderLineHighlight: 'none',
    });
    const start = latest.current;
    const models = {
      original: monaco.editor.createModel(start.original, start.language),
      modified: monaco.editor.createModel(start.modified, start.language),
    };
    instance.setModel(models);
    // Monaco 0.58 clears the diff editor's own aria labels; naming each side after creation sticks.
    instance.getOriginalEditor().updateOptions({ ariaLabel: originalLabel });
    instance.getModifiedEditor().updateOptions({ ariaLabel: modifiedLabel });
    const subs = (['original', 'modified'] as const).map((side) =>
      models[side].onDidChangeContent(() => {
        if (!writing.current) changed.current?.(side, models[side].getValue());
      }),
    );
    editor.current = instance;
    return () => {
      for (const s of subs) s.dispose();
      instance.dispose();
      models.original.dispose();
      models.modified.dispose();
      editor.current = null;
    };
  }, [originalLabel, modifiedLabel, readOnly]);

  useEffect(() => {
    const model = editor.current?.getModel();
    if (!model) return;
    for (const [m, text] of [
      [model.original, original],
      [model.modified, modified],
    ] as const) {
      if (m.getValue() !== text) {
        writing.current = true;
        m.setValue(text);
        writing.current = false;
      }
      monaco.editor.setModelLanguage(m, language);
    }
  }, [original, modified, language]);

  useEffect(() => {
    monaco.editor.setTheme(resolved === 'dark' ? 'vs-dark' : 'vs');
  }, [resolved]);

  return <div ref={host} className="h-[26rem] w-full rounded-md border border-border" />;
}
