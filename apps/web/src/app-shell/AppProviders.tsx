import type { ReactNode } from 'react';
import { CommandPaletteProvider } from '@/command/palette-state.tsx';
import { ThemeProvider } from '@/theme/ThemeProvider.tsx';
import { TooltipProvider } from '@/ui/tooltip.tsx';
import { AiPanelProvider } from './ai-panel-state.tsx';

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <TooltipProvider delayDuration={300}>
        <AiPanelProvider>
          <CommandPaletteProvider>{children}</CommandPaletteProvider>
        </AiPanelProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
