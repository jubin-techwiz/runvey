import * as monaco from 'monaco-editor/editor/editor.api.js';
// The editor's own features (code lens, hover, folding…), which the JSON language support needs;
// the bare editor API alone logs "depends on UNKNOWN service" errors.
import 'monaco-editor/features/register.all.js';
import 'monaco-editor/languages/features/json/register.js';
import 'monaco-editor/languages/definitions/xml/register.js';
import 'monaco-editor/languages/definitions/html/register.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import JsonWorker from 'monaco-editor/languages/features/json/json.worker.js?worker';
import { useEffect, useRef } from 'react';
import { useTheme } from '@/theme/ThemeProvider.tsx';

// Monaco is bundled with the app (no CDN), and its workers are same-origin files, so the
// Content-Security-Policy needs no new sources. Only the languages response bodies use are
// loaded. This module is loaded on demand: it is large.
self.MonacoEnvironment = {
  getWorker: (_id: string, label: string) =>
    label === 'json' ? new JsonWorker() : new EditorWorker(),
};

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
