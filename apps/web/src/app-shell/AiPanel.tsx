import { Sparkles } from 'lucide-react';
import { useHotkey } from '@/lib/hotkeys.ts';
import { useRestoreFocus } from '@/lib/restore-focus.ts';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui/sheet.tsx';
import { useAiPanel } from './ai-panel-state.tsx';

export function AiPanel() {
  const { open, setOpen, toggle } = useAiPanel();
  // Allowed in inputs on purpose: from M4 the panel holds a chat box, and the same
  // shortcut must close it from there.
  useHotkey('mod+j', toggle, { allowInInputs: true });
  const restoreFocus = useRestoreFocus(open);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        side="right"
        className="w-full bg-surface-raised sm:max-w-md"
        data-testid="ai-panel"
        onCloseAutoFocus={restoreFocus}
      >
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" aria-hidden="true" />
            AI assistant
          </SheetTitle>
          <SheetDescription>
            AI help is coming soon. It will know the page you're on and can explain failures,
            suggest assertions and generate tests.
          </SheetDescription>
        </SheetHeader>
      </SheetContent>
    </Sheet>
  );
}
