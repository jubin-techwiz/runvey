import type { ApiSource, Environment } from '@runvey/contracts';
import { Link } from '@tanstack/react-router';
import { cn } from '@/lib/utils.ts';
import { ProductionChip } from './ProductionBadge.tsx';

// Where each API and web app points in every environment, side by side: the tiers at a glance.
// A wide container shows a table; a narrow one the same cells as a list per API.

type Cell = { text: string; tone: 'host' | 'muted' | 'warning' };
type Row = { key: string; name: string; kind: 'API' | 'Web app'; cells: Cell[] };

// The host of a URL, or the URL itself when it is a template ({{host}}) or not a URL.
function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

const NOT_SET: Cell = { text: 'Not set', tone: 'warning' };

// The same precedence as a run: the environment's URL for the API, its fallback, the API's own.
function apiCell(env: Environment, sourceId: string, ownUrl: string | null): Cell {
  const row = env.apis.find((a) => a.sourceId === sourceId);
  if (row?.baseUrl) return { text: hostOf(row.baseUrl), tone: 'host' };
  if (env.baseUrl) return { text: 'Uses fallback', tone: 'muted' };
  if (ownUrl) return { text: 'Uses its own URL', tone: 'muted' };
  return NOT_SET;
}

export function gridRows(
  environments: readonly Environment[],
  sources: readonly ApiSource[],
): Row[] {
  const apis = new Map<string, { name: string; ownUrl: string | null }>();
  for (const s of sources) apis.set(s.id, { name: s.name, ownUrl: s.detectedBaseUrl });
  for (const e of environments) {
    for (const a of e.apis) {
      if (!apis.has(a.sourceId)) apis.set(a.sourceId, { name: a.sourceName, ownUrl: null });
    }
  }
  // Web apps by name, whatever the case; shown as first written.
  const apps = new Map<string, string>();
  for (const e of environments) {
    for (const w of e.webApps)
      if (!apps.has(w.name.toLowerCase())) apps.set(w.name.toLowerCase(), w.name);
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  const apiRows: Row[] = [...apis.entries()]
    .map(([id, a]) => ({
      key: `api:${id}`,
      name: a.name,
      kind: 'API' as const,
      cells: environments.map((e) => apiCell(e, id, a.ownUrl)),
    }))
    .sort(byName);
  const appRows: Row[] = [...apps.entries()]
    .map(([key, name]) => ({
      key: `app:${key}`,
      name,
      kind: 'Web app' as const,
      cells: environments.map((e) => {
        const app = e.webApps.find((w) => w.name.toLowerCase() === key);
        return app ? { text: hostOf(app.url), tone: 'host' as const } : NOT_SET;
      }),
    }))
    .sort(byName);
  return [...apiRows, ...appRows];
}

const TONE: Record<Cell['tone'], string> = {
  host: 'font-mono text-text',
  muted: 'text-muted-text',
  warning: 'font-medium text-warning',
};

function CellLink({ env, row, cell }: { env: Environment; row: Row; cell: Cell }) {
  return (
    <Link
      to="/settings/environments"
      search={{ env: env.id }}
      aria-label={`${row.name} in ${env.name}: ${cell.text}`}
      className={cn('rounded-sm hover:underline', TONE[cell.tone])}
    >
      {cell.text}
    </Link>
  );
}

export function EnvironmentGrid({
  environments,
  sources,
}: {
  environments: readonly Environment[];
  sources: readonly ApiSource[];
}) {
  const rows = gridRows(environments, sources);
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="env-grid" className="@container grid gap-2">
      <h2 id="env-grid" className="text-sm font-semibold text-text">
        Where each API and web app points
      </h2>
      <div className="hidden overflow-x-auto rounded-lg border border-border @2xl:block">
        <table aria-labelledby="env-grid" className="w-full text-left text-sm">
          <thead className="bg-surface text-xs text-muted-text">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                API or web app
              </th>
              {environments.map((e) => (
                <th key={e.id} scope="col" className="px-3 py-2 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    {e.name}
                    {e.protected ? <ProductionChip /> : null}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-border">
                <th scope="row" className="px-3 py-2 font-medium text-text">
                  <span className="grid">
                    <span>{r.name}</span>
                    <span className="text-xs font-normal text-muted-text">{r.kind}</span>
                  </span>
                </th>
                {r.cells.map((c, i) => {
                  const env = environments[i] as Environment;
                  return (
                    <td key={env.id} className="px-3 py-2">
                      <CellLink env={env} row={r} cell={c} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul aria-label="Environments by API" className="grid gap-2 @2xl:hidden">
        {rows.map((r) => (
          <li key={r.key} className="rounded-lg border border-border p-3">
            <p className="text-sm font-medium text-text">
              {r.name} <span className="text-xs font-normal text-muted-text">{r.kind}</span>
            </p>
            <dl className="mt-2 grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
              {r.cells.map((c, i) => {
                const env = environments[i] as Environment;
                return (
                  <div key={env.id} className="contents">
                    <dt className="flex min-w-0 items-center gap-1 text-muted-text">
                      <span className="truncate">{env.name}</span>
                      {env.protected ? <ProductionChip /> : null}
                    </dt>
                    <dd className="min-w-0 truncate">
                      <CellLink env={env} row={r} cell={c} />
                    </dd>
                  </div>
                );
              })}
            </dl>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-text">
        <span className="font-medium text-warning">Not set</span>: requests or browser steps for it
        fail on that environment. <span className="font-medium">Uses fallback</span>: it goes to the
        environment's fallback base URL.
      </p>
    </section>
  );
}
