import type { AiFeature, AiSubject } from '@runvey/contracts';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

// What the page shows, for the ✦ panel's context chip, like "Run 48 · Checkout flow".
export type PageSubject = AiSubject & { label: string };

type AiPanelState = {
  open: boolean;
  setOpen: (v: boolean) => void;
  toggle: () => void;
  // Set by pages; null on pages about no one object.
  subject: PageSubject | null;
  setSubject: (s: PageSubject | null) => void;
  // An action picked in the panel's actions row, for the page to run where its result shows.
  requested: AiFeature | null;
  requestAction: (f: AiFeature) => void;
  clearRequest: () => void;
};

const AiPanelContext = createContext<AiPanelState | null>(null);

export function AiPanelProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState<PageSubject | null>(null);
  const [requested, setRequested] = useState<AiFeature | null>(null);
  const toggle = useCallback(() => setOpen((v) => !v), []);
  const requestAction = useCallback((f: AiFeature) => {
    setRequested(f);
    setOpen(false);
  }, []);
  const clearRequest = useCallback(() => setRequested(null), []);
  const value = useMemo(
    () => ({ open, setOpen, toggle, subject, setSubject, requested, requestAction, clearRequest }),
    [open, toggle, subject, requested, requestAction, clearRequest],
  );
  return <AiPanelContext.Provider value={value}>{children}</AiPanelContext.Provider>;
}

export function useAiPanel(): AiPanelState {
  const ctx = useContext(AiPanelContext);
  if (!ctx) throw new Error('useAiPanel must be used inside AiPanelProvider');
  return ctx;
}

// A page names the object it shows while it is mounted; leaving the page clears it.
export function usePageSubject(subject: PageSubject | null): void {
  const { setSubject } = useAiPanel();
  const kind = subject?.kind;
  const id = subject?.id;
  const label = subject?.label;
  useEffect(() => {
    if (kind === undefined || id === undefined || label === undefined) return;
    setSubject({ kind, id, label });
    return () => setSubject(null);
  }, [kind, id, label, setSubject]);
}
