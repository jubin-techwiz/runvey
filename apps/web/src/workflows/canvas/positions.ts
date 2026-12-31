// Where a person put each box on a workflow's canvas: kept in this browser only, never on the
// server. Boxes without a position sit in a column in step order.

export type Positions = Record<string, { x: number; y: number }>;

const keyOf = (workflowId: string) => `runvey.canvas.${workflowId}`;
const isPoint = (v: unknown): v is { x: number; y: number } =>
  typeof v === 'object' &&
  v !== null &&
  Number.isFinite((v as { x?: unknown }).x) &&
  Number.isFinite((v as { y?: unknown }).y);

export function loadPositions(workflowId: string): Positions {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(keyOf(workflowId)) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const out: Positions = {};
    for (const [id, point] of Object.entries(parsed)) {
      if (isPoint(point)) out[id] = { x: point.x, y: point.y };
    }
    return out;
  } catch {
    return {};
  }
}

export function savePositions(workflowId: string, positions: Positions): void {
  try {
    localStorage.setItem(keyOf(workflowId), JSON.stringify(positions));
  } catch {
    // Storage full or blocked: positions just aren't remembered.
  }
}

export const defaultPosition = (index: number) => ({ x: 0, y: index * 140 });
