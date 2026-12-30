// One key of a JSON object as a JSONPath segment: `.name` when it is a plain name, otherwise a
// quoted bracket with backslashes and quotes escaped. null for a key the path parser can't name
// (one with [ or ]): a check or extract on it would never match, so callers leave it out.
export function keySegment(key: string): string | null {
  if (/^[A-Za-z_]\w*$/.test(key)) return `.${key}`;
  if (/[[\]]/.test(key)) return null;
  return `['${key.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}']`;
}
