// The order a canvas's lines give its boxes. The boxes are joined in step order; drawing a new
// line from one box to another moves the target to just after the source, whichever way it runs.

export type Link = { source: string; target: string };

export function placeAfter(ids: string[], { source, target }: Link): string[] {
  if (source === target || !ids.includes(source) || !ids.includes(target)) return ids;
  const rest = ids.filter((id) => id !== target);
  rest.splice(rest.indexOf(source) + 1, 0, target);
  return rest;
}

// The lines that join steps in their order.
export const chainOf = (ids: string[]): Link[] =>
  ids.slice(1).map((target, i) => ({ source: ids[i] as string, target }));
