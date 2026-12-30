// Monaco's features, languages and workers, set up once for every editor that uses it.
// The editor's own features (code lens, hover, folding…), which the JSON language support needs;
// the bare editor API alone logs "depends on UNKNOWN service" errors.
import 'monaco-editor/features/register.all.js';
import 'monaco-editor/languages/features/json/register.js';
import 'monaco-editor/languages/definitions/xml/register.js';
import 'monaco-editor/languages/definitions/html/register.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import JsonWorker from 'monaco-editor/languages/features/json/json.worker.js?worker';

// Monaco is bundled with the app (no CDN), and its workers are same-origin files, so the
// Content-Security-Policy needs no new sources. Only the languages response bodies use are
// loaded. This module is loaded on demand: it is large.
self.MonacoEnvironment = {
  getWorker: (_id: string, label: string) =>
    label === 'json' ? new JsonWorker() : new EditorWorker(),
};
