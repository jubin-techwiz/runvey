import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/ui/dialog.tsx';
import { findTool, type Tool } from './registry.ts';
import { ToolActions, useToolBody } from './ToolFrame.tsx';
import { takeSeed, useCloseTool, useDialogTool } from './tool-dialog-state.tsx';

function Body({ tool }: { tool: Tool }) {
  const [seed] = useState(() => takeSeed(tool.id));
  const { body, clear } = useToolBody(tool, seed);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b px-5 py-3 pr-12">
        <DialogTitle className="text-base">{tool.name}</DialogTitle>
        <DialogDescription className="min-w-0 flex-1 truncate text-sm text-muted-text">
          {tool.description}
        </DialogDescription>
        <ToolActions tool={tool} onClear={clear} />
      </div>
      <div className="min-h-0 overflow-y-auto px-5 py-4">{body}</div>
    </>
  );
}

// A tool opened from ⌘K or a page: a large dialog (full screen on a phone) over the page.
export function ToolDialog() {
  const id = useDialogTool();
  const close = useCloseTool();
  const tool = id ? findTool(id) : undefined;
  return (
    <Dialog open={tool !== undefined} onOpenChange={(open) => (open ? undefined : close())}>
      {tool ? (
        <DialogContent
          className="flex h-dvh max-h-none w-screen max-w-none flex-col gap-0 rounded-none bg-surface-raised p-0 sm:h-[90vh] sm:w-[90vw] sm:max-w-[90vw] sm:rounded-lg"
          aria-describedby={undefined}
        >
          <Body key={tool.id} tool={tool} />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
