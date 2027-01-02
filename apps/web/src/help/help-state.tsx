import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useAiPanel } from '@/app-shell/ai-panel-state.tsx';

type HelpState = {
  open: boolean;
  setOpen: (v: boolean) => void;
  query: string;
  setQuery: (q: string) => void;
};

const HelpContext = createContext<HelpState | null>(null);

// The Help sheet's state. It and the ✦ panel share the right edge, so opening one closes the other.
export function HelpProvider({ children }: { children: ReactNode }) {
  const ai = useAiPanel();
  const [open, setOpenState] = useState(false);
  const [query, setQuery] = useState('');
  const setAiOpen = ai.setOpen;
  const setOpen = useCallback(
    (v: boolean) => {
      if (v) setAiOpen(false);
      setOpenState(v);
    },
    [setAiOpen],
  );
  useEffect(() => {
    if (ai.open) setOpenState(false);
  }, [ai.open]);
  const value = useMemo(() => ({ open, setOpen, query, setQuery }), [open, setOpen, query]);
  return <HelpContext.Provider value={value}>{children}</HelpContext.Provider>;
}

export function useHelp(): HelpState {
  const ctx = useContext(HelpContext);
  if (!ctx) throw new Error('useHelp must be used inside HelpProvider');
  return ctx;
}
