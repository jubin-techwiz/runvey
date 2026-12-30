import * as monaco from 'monaco-editor/editor/editor.api.js';
import { useEffect, useRef } from 'react';
import { useTheme } from '@/theme/ThemeProvider.tsx';
import './monaco-setup.ts';

export default function MonacoViewer({
  value,
  language,
  label,
}: {
  value: string;
  language: string;
  label: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const { resolved } = useTheme();

  useEffect(() => {
    if (!host.current) return;
    const instance = monaco.editor.create(host.current, {
      value: '',
      language: 'plaintext',
      readOnly: true,
      domReadOnly: true,
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      wordWrap: 'on',
      fontFamily: "'JetBrains Mono Variable', ui-monospace, monospace",
      fontSize: 13,
      ariaLabel: label,
      renderLineHighlight: 'none',
      folding: true,
    });
    editor.current = instance;
    return () => {
      instance.getModel()?.dispose();
      instance.dispose();
      editor.current = null;
    };
  }, [label]);

  useEffect(() => {
    const instance = editor.current;
    if (!instance) return;
    const old = instance.getModel();
    instance.setModel(monaco.editor.createModel(value, language));
    old?.dispose();
  }, [value, language]);

  useEffect(() => {
    monaco.editor.setTheme(resolved === 'dark' ? 'vs-dark' : 'vs');
  }, [resolved]);

  return <div ref={host} className="h-full min-h-64 w-full" />;
}
