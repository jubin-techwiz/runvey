import type { WebApp } from './environments.ts';

// The web app a URL belongs to: the longest web app address it starts with, ending at a path
// boundary, so https://a.example/shop matches /shop/cart but never /shopping.
export function matchWebApp(
  url: string,
  webApps: readonly WebApp[],
): { name: string; rest: string } | null {
  const byLength = [...webApps].sort((a, b) => b.url.length - a.url.length);
  for (const app of byLength) {
    if (!url.startsWith(app.url)) continue;
    const rest = url.slice(app.url.length);
    if (rest === '' || /^[/?#]/.test(rest)) return { name: app.name, rest };
  }
  return null;
}

// The value written with its web app's name ({{shop}}/checkout), or unchanged when none matches.
export function toWebAppValue(value: string, webApps: readonly WebApp[]): string {
  const m = matchWebApp(value, webApps);
  return m ? `{{${m.name}}}${m.rest}` : value;
}
