import { useEffect, useRef } from 'react';
import { isMac } from './platform.ts';

// Single letters (j, k) are for lists on the page; `g x` sequences go to sections.
export type HotkeyCombo = 'mod+k' | 'mod+j' | 'shift+/' | 'j' | 'k' | `g ${string}`;

const SEQUENCE_WINDOW_MS = 1000;
let lastG = 0;

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

function matches(combo: HotkeyCombo, e: KeyboardEvent): boolean {
  const key = e.key.toLowerCase();
  if (combo === 'mod+k' || combo === 'mod+j') {
    const mod = isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    return mod && !e.altKey && key === combo.slice(-1);
  }
  if (combo === 'shift+/') return e.key === '?' || (e.shiftKey && e.key === '/');
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  if (combo === 'j' || combo === 'k') return key === combo && !e.shiftKey;
  const letter = combo.slice(2).toLowerCase();
  const now = Date.now();
  if (key === 'g') {
    lastG = now;
    return false;
  }
  if (key === letter && lastG > 0 && now - lastG <= SEQUENCE_WINDOW_MS) {
    lastG = 0;
    return true;
  }
  return false;
}

export function useHotkey(
  combo: HotkeyCombo,
  handler: (e: KeyboardEvent) => void,
  opts?: { allowInInputs?: boolean },
): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  const allowInInputs = opts?.allowInInputs ?? false;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!allowInInputs && isTypingTarget(e.target)) return;
      if (!matches(combo, e)) return;
      e.preventDefault();
      handlerRef.current(e);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [combo, allowInInputs]);
}
