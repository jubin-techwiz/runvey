import type { AssertionResult } from '@runvey/contracts';
import { RunStatus } from './status.tsx';

// Expected against actual, failed rows first so the reason is the first thing you read.
export function AssertionTable({ assertions }: { assertions: AssertionResult[] }) {
  if (assertions.length === 0)
    return <p className="text-sm text-muted-text">This step has no assertions.</p>;
  const rows = [...assertions.filter((a) => !a.passed), ...assertions.filter((a) => a.passed)];
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table aria-label="Assertions" className="w-full text-left text-sm">
        <thead className="bg-surface text-xs text-muted-text">
          <tr className="border-b border-border">
            <th scope="col" className="px-3 py-2 font-medium">
              Result
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Assertion
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Expected
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Actual
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: results have no id
            <tr key={i} className="border-b border-border align-top last:border-0">
              <td className="px-3 py-2">
                <RunStatus status={a.passed ? 'passed' : 'failed'} />
              </td>
              <td className="px-3 py-2 font-mono text-xs">{a.name}</td>
              <td className="px-3 py-2 font-mono text-xs break-all">{a.expected ?? '—'}</td>
              <td className="px-3 py-2 font-mono text-xs break-all">
                {a.actual ?? (a.passed ? '—' : 'No match')}
                {a.detail ? (
                  <span className="block font-sans text-muted-text">{a.detail}</span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
