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

// Postgres text and jsonb can't hold U+0000, and API responses sometimes carry it. Stored
// copies show it as U+FFFD (the replacement character) instead of failing the write.
export function withoutNul<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_key, v: unknown) =>
      typeof v === 'string' ? v.replaceAll('\u0000', '\uFFFD') : v,
    ),
  ) as T;
}
