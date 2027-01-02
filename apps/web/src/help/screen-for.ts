import type { HelpScreen } from '@runvey/contracts';

const parts = (path: string) => path.split('/').filter(Boolean);

// The help screen for where the person is: its route pattern (as in the route tree, with $param
// segments) matches the path, and a screen that names a tab wins when the page shows that tab.
export function screenFor(
  pathname: string,
  search: Record<string, unknown>,
  screens: readonly HelpScreen[],
): HelpScreen | undefined {
  const path = parts(pathname);
  const matches = screens.filter((s) => {
    const pattern = parts(s.route);
    return (
      pattern.length === path.length &&
      pattern.every((seg, i) => (seg.startsWith('$') ? path[i] !== '' : seg === path[i]))
    );
  });
  const tab = typeof search.tab === 'string' ? search.tab : null;
  return (
    matches.find((s) => s.tab !== null && s.tab === tab) ?? matches.find((s) => s.tab === null)
  );
}
