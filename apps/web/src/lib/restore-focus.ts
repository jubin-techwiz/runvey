import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * Returns focus to whatever had it when an overlay opened. Radix dialogs return focus
 * only to their own Trigger, and Runvey's overlays open from hotkeys and from buttons
 * elsewhere in the shell, so without this focus falls to <body> on close (WCAG 2.4.3).
 *
 * The layout effect runs before Radix moves focus into the overlay. Pass the result
 * to the overlay content's onCloseAutoFocus.
 */
// An item in a dropdown menu disappears with the menu, so return to the menu's button. A panel
// that closes as it opens another overlay (the Help sheet) names where focus goes instead.
function focusOrigin(el: HTMLElement): HTMLElement {
  const triggerId =
    el.closest('[role="menu"]')?.getAttribute('aria-labelledby') ??
    el.closest('[data-focus-return]')?.getAttribute('data-focus-return');
  const trigger = triggerId ? document.getElementById(triggerId) : null;
  return trigger ?? el;
}

export function useRestoreFocus(open: boolean): (event: Event) => void {
  const returnTo = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (
      open &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
    ) {
      returnTo.current = focusOrigin(document.activeElement);
    }
  }, [open]);
  return useCallback((event: Event) => {
    const target = returnTo.current;
    returnTo.current = null;
    if (target?.isConnected) {
      event.preventDefault();
      target.focus();
    }
  }, []);
}
