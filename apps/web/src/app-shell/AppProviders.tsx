import type { ReactNode } from 'react';
import { CommandPaletteProvider } from '@/command/palette-state.tsx';
import { Toaster } from '@/components/Toaster.tsx';
import { HelpProvider } from '@/help/help-state.tsx';
import { ThemeProvider } from '@/theme/ThemeProvider.tsx';
import { TooltipProvider } from '@/ui/tooltip.tsx';
import { AiPanelProvider } from './ai-panel-state.tsx';

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <TooltipProvider delayDuration={300}>
        <AiPanelProvider>
          <HelpProvider>
            <CommandPaletteProvider>
              {children}
              <Toaster />
            </CommandPaletteProvider>
          </HelpProvider>
        </AiPanelProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
