// "https://a.example/v1///" → "https://a.example/v1". A loop, not /\/+$/: that regex retries from
// every slash, so a long run of slashes not at the end takes quadratic time.
export function trimTrailingSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 47) end--;
  return text.slice(0, end);
}

// An ILIKE pattern that matches `q` anywhere, with its own % _ and \ taken literally.
export function likeContains(q: string): string {
  return `%${q.replace(/[\\%_]/g, '\\$&')}%`;
}
