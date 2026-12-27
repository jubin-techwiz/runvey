import { Sparkles } from 'lucide-react';
import { useHotkey } from '@/lib/hotkeys.ts';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui/sheet.tsx';
import { useAiPanel } from './ai-panel-state.tsx';

export function AiPanel() {
  const { open, setOpen, toggle } = useAiPanel();
  useHotkey('mod+j', toggle, { allowInInputs: true });
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        side="right"
        className="w-full bg-surface-raised sm:max-w-md"
        data-testid="ai-panel"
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
