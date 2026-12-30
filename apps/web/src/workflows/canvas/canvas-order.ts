// The order a canvas's lines give its boxes. Every box has at most one line out and one line in;
// the chain starts at the first box, in the current order, with no line into it.

export type Link = { source: string; target: string };

export function orderFromEdges(ids: string[], edges: Link[]): string[] {
  const known = new Set(ids);
  const next = new Map<string, string>();
  const hasIncoming = new Set<string>();
  for (const { source, target } of edges) {
    if (source === target || !known.has(source) || !known.has(target)) continue;
    if (!next.has(source)) next.set(source, target);
    hasIncoming.add(target);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  let at = ids.find((id) => !hasIncoming.has(id)) ?? ids[0];
  // A cycle stops at the first box seen twice.
  while (at !== undefined && !seen.has(at)) {
    out.push(at);
    seen.add(at);
    at = next.get(at);
  }
  for (const id of ids) if (!seen.has(id)) out.push(id);
  return out;
}

// A new line from source to target replaces source's line out and target's line in.
export function connect<E extends Link>(edges: E[], link: Link): Array<E | Link> {
  if (link.source === link.target) return edges;
  return [
    ...edges.filter((e) => e.source !== link.source && e.target !== link.target),
    { source: link.source, target: link.target },
  ];
}

// The lines that join steps in their order.
export const chainOf = (ids: string[]): Link[] =>
  ids.slice(1).map((target, i) => ({ source: ids[i] as string, target }));
