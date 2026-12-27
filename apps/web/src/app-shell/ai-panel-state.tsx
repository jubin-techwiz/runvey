import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';

type AiPanelState = { open: boolean; setOpen: (v: boolean) => void; toggle: () => void };

const AiPanelContext = createContext<AiPanelState | null>(null);

export function AiPanelProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((v) => !v), []);
  const value = useMemo(() => ({ open, setOpen, toggle }), [open, toggle]);
  return <AiPanelContext.Provider value={value}>{children}</AiPanelContext.Provider>;
}

export function useAiPanel(): AiPanelState {
  const ctx = useContext(AiPanelContext);
  if (!ctx) throw new Error('useAiPanel must be used inside AiPanelProvider');
  return ctx;
}
