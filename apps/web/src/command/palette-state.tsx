import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';

type PaletteState = {
  open: boolean;
  setOpen: (v: boolean) => void;
  /** The element that had focus when the palette opened; focus returns there on close. */
  returnFocusTo: RefObject<HTMLElement | null>;
};

const PaletteContext = createContext<PaletteState | null>(null);

export function CommandPaletteProvider({ children }: { children: ReactNode }) {
  const [open, setOpenState] = useState(false);
  const returnFocusTo = useRef<HTMLElement | null>(null);
  const setOpen = useCallback((v: boolean) => {
    if (v && document.activeElement instanceof HTMLElement)
      returnFocusTo.current = document.activeElement;
    setOpenState(v);
  }, []);
  const value = useMemo(() => ({ open, setOpen, returnFocusTo }), [open, setOpen]);
  return <PaletteContext.Provider value={value}>{children}</PaletteContext.Provider>;
}

export function useCommandPalette(): PaletteState {
  const ctx = useContext(PaletteContext);
  if (!ctx) throw new Error('useCommandPalette must be used inside CommandPaletteProvider');
  return ctx;
}
