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

// What the page shows, for the ✦ panel's context chip, like "Run 48 · Checkout flow". A
// workflow adds its version and step ids (for Review), an endpoint its operation (for Generate).
export type PageSubject = AiSubject & {
  label: string;
  version?: number;
  stepIds?: string[];
  operationId?: string;
};

export type AiPanelMode = 'assistant' | 'help';

// One Ask AI exchange shown in Help mode. Kept here (not in the view) so closing the panel keeps
// it; nothing is stored, so a reload starts afresh.
export type AskCitation = { n: number; articleId: string; anchor: string | null; title: string };
export type AskArticle = { id: string; title: string; collection: string; type: string };
export type AskItem = {
  id: string;
  question: string;
  answer: string;
  state: 'streaming' | 'done' | 'stopped' | 'error';
  citations: AskCitation[];
  notCovered: boolean;
  closest: AskArticle[];
  error?: string;
};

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
  // Assistant (the chat about this page) or Help (Ask AI, answered from the help articles).
  mode: AiPanelMode;
  setMode: (m: AiPanelMode) => void;
  // Opens the panel in Help mode; with a question, asks it.
  openHelpMode: (question?: string) => void;
  // A question handed over by openHelpMode, for the Help view to ask once (then cleared).
  pendingQuestion: string | null;
  takeQuestion: () => string | null;
  askItems: AskItem[];
  setAskItems: (change: (items: AskItem[]) => AskItem[]) => void;
};

const AiPanelContext = createContext<AiPanelState | null>(null);

export function AiPanelProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState<PageSubject | null>(null);
  const [requested, setRequested] = useState<AiFeature | null>(null);
  const [mode, setMode] = useState<AiPanelMode>('assistant');
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [askItems, setAskItemsState] = useState<AskItem[]>([]);
  const setAskItems = useCallback(
    (change: (items: AskItem[]) => AskItem[]) => setAskItemsState(change),
    [],
  );
  const openHelpMode = useCallback((question?: string) => {
    setMode('help');
    setPendingQuestion(question?.trim() ? question.trim() : null);
    setOpen(true);
  }, []);
  const takeQuestion = useCallback(() => {
    const q = pendingQuestion;
    if (q !== null) setPendingQuestion(null);
    return q;
  }, [pendingQuestion]);
  const toggle = useCallback(() => setOpen((v) => !v), []);
  const requestAction = useCallback((f: AiFeature) => {
    setRequested(f);
    setOpen(false);
  }, []);
  const clearRequest = useCallback(() => setRequested(null), []);
  const value = useMemo(
    () => ({
      open,
      setOpen,
      toggle,
      subject,
      setSubject,
      requested,
      requestAction,
      clearRequest,
      mode,
      setMode,
      openHelpMode,
      pendingQuestion,
      takeQuestion,
      askItems,
      setAskItems,
    }),
    [
      open,
      toggle,
      subject,
      requested,
      requestAction,
      clearRequest,
      mode,
      openHelpMode,
      pendingQuestion,
      takeQuestion,
      askItems,
      setAskItems,
    ],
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
  const version = subject?.version;
  const operationId = subject?.operationId;
  const steps = subject?.stepIds?.join(' ');
  useEffect(() => {
    if (kind === undefined || id === undefined || label === undefined) return;
    setSubject({
      kind,
      id,
      label,
      ...(version !== undefined ? { version } : {}),
      ...(operationId !== undefined ? { operationId } : {}),
      ...(steps !== undefined ? { stepIds: steps ? steps.split(' ') : [] } : {}),
    });
    return () => setSubject(null);
  }, [kind, id, label, version, operationId, steps, setSubject]);
}
