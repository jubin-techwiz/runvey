import { useLocation, useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
import { useCallback } from 'react';

// Tools open from ⌘K (and "Copy as code", "Open Cron Studio"…) as a dialog over the page. The
// address bar shows /tools/<id> (a route mask), so a reload or a shared link shows the tool's
// page; the page it was opened on stays underneath, and closing goes back to it.

// The seed a tool was opened with, handed over once. Held in memory only.
const seeds = new Map<string, unknown>();
export function takeSeed(id: string): unknown {
  const seed = seeds.get(id);
  seeds.delete(id);
  return seed;
}

const TOOL_PATH = /^\/tools\/([^/]+)\/?$/;

// The tool shown as a dialog, when there is one.
export function useDialogTool(): string | null {
  const masked = useRouterState({ select: (s) => s.location.maskedLocation?.pathname ?? null });
  return masked ? (TOOL_PATH.exec(masked)?.[1] ?? null) : null;
}

export function useOpenTool(): (id: string, seed?: unknown) => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(
    (id: string, seed?: unknown) => {
      if (seed !== undefined) seeds.set(id, seed);
      else seeds.delete(id);
      // Opened from a tool page itself: just go to the other tool's page.
      if (TOOL_PATH.test(location.pathname)) {
        void navigate({ to: '/tools/$toolId', params: { toolId: id } });
        return;
      }
      void navigate({
        to: location.pathname,
        search: location.search,
        hash: location.hash,
        // The router skips a navigation to the same place; this marks it as a new entry.
        state: { toolDialog: id },
        mask: { to: '/tools/$toolId', params: { toolId: id }, unmaskOnReload: true },
      } as never);
    },
    [navigate, location],
  );
}

export function useCloseTool(): () => void {
  const router = useRouter();
  return useCallback(() => {
    const open = router.history.location;
    router.history.back();
    // Chromium ignores the first history.back() after the page starts a download (an <a download>
    // click counts as a navigation). If the dialog's entry is still current, replace it with the
    // page under the dialog, so Close and Escape always work.
    window.setTimeout(() => {
      if (router.history.location !== open) return;
      const page = router.state.location;
      void router.navigate({
        to: page.pathname,
        search: page.search,
        hash: page.hash,
        replace: true,
      } as never);
    }, CLOSE_FALLBACK_MS);
  }, [router]);
}

const CLOSE_FALLBACK_MS = 250;
