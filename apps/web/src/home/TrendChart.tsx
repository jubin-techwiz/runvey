import type { HomeSummary } from '@runvey/contracts';
import { useState } from 'react';
import { cn } from '@/lib/utils.ts';
import { Button } from '@/ui/button.tsx';

const dayLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
// The date is the browser's own day (Home asks with its time zone), so read it as local.
export const formatDay = (date: string) => dayLabel.format(new Date(`${date}T00:00:00`));

const HEIGHT = 120;
const BAR = 14;
const GAP = 8;

// Passed and failed runs per day as stacked bars, in plain SVG with the theme's colours, and the
// same numbers as a table for screen readers (and anyone who asks for it).
export function TrendChart({ trend }: { trend: HomeSummary['trend'] }) {
  const [asTable, setAsTable] = useState(false);
  const max = Math.max(1, ...trend.map((d) => d.passed + d.failed));
  const width = trend.length * (BAR + GAP);
  const scale = (n: number) => (n / max) * (HEIGHT - 4);
  const total = trend.reduce((n, d) => n + d.passed + d.failed, 0);
  return (
    <div className="grid gap-2">
      <svg
        role="img"
        aria-label={`Passed and failed runs per day, last ${trend.length} days: ${total} runs`}
        viewBox={`0 0 ${width} ${HEIGHT}`}
        className="h-32 w-full"
        preserveAspectRatio="none"
      >
        {trend.map((d, i) => {
          const passed = scale(d.passed);
          const failed = scale(d.failed);
          const x = i * (BAR + GAP) + GAP / 2;
          return (
            <g key={d.date}>
              <rect
                x={x}
                y={HEIGHT - passed}
                width={BAR}
                height={passed}
                className="fill-success"
                rx={2}
              />
              <rect
                x={x}
                y={HEIGHT - passed - failed}
                width={BAR}
                height={failed}
                className="fill-danger"
                rx={2}
              />
            </g>
          );
        })}
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-text">
        <span className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span aria-hidden="true" className="size-2.5 rounded-sm bg-success" />
            Passed
          </span>
          <span className="flex items-center gap-1">
            <span aria-hidden="true" className="size-2.5 rounded-sm bg-danger" />
            Failed
          </span>
        </span>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={asTable}
          onClick={() => setAsTable(!asTable)}
        >
          {asTable ? 'Hide table' : 'Show as table'}
        </Button>
      </div>
      <table aria-label="Runs per day" className={cn('text-left text-sm', !asTable && 'sr-only')}>
        <thead className="text-xs text-muted-text">
          <tr>
            <th scope="col" className="py-1 pr-4 font-medium">
              Day
            </th>
            <th scope="col" className="py-1 pr-4 font-medium">
              Passed
            </th>
            <th scope="col" className="py-1 font-medium">
              Failed
            </th>
          </tr>
        </thead>
        <tbody>
          {trend.map((d) => (
            <tr key={d.date}>
              <td className="py-0.5 pr-4">{formatDay(d.date)}</td>
              <td className="py-0.5 pr-4">{d.passed}</td>
              <td className="py-0.5">{d.failed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
