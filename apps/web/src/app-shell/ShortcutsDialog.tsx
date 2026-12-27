import { useHotkey } from '@/lib/hotkeys.ts';
import { modKeyLabel } from '@/lib/platform.ts';
import { useRestoreFocus } from '@/lib/restore-focus.ts';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/ui/dialog.tsx';
import { Kbd, KbdGroup } from '@/ui/kbd.tsx';
import { ALL_NAV } from './nav-items.ts';

type Row = { label: string; keys: string[] };

function rows(): Row[] {
  const mod = modKeyLabel();
  return [
    ...ALL_NAV.map((item) => ({ label: `Go to ${item.label}`, keys: item.shortcut.split(' ') })),
    { label: 'Search pages, tools and actions', keys: [mod, 'K'] },
    { label: 'Open or close the AI assistant', keys: [mod, 'J'] },
    { label: 'Show keyboard shortcuts', keys: ['?'] },
  ];
}

export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  useHotkey('shift+/', () => onOpenChange(true));
  const restoreFocus = useRestoreFocus(open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-surface-raised" onCloseAutoFocus={restoreFocus}>
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Letters pressed one after the other, like G then R, work anywhere outside a text field.
          </DialogDescription>
        </DialogHeader>
        <table className="w-full text-sm">
          <tbody>
            {rows().map((row) => (
              <tr key={row.label} className="border-t">
                <td className="py-2">{row.label}</td>
                <td className="py-2 text-right">
                  <KbdGroup>
                    {row.keys.map((k) => (
                      <Kbd key={k}>{k}</Kbd>
                    ))}
                  </KbdGroup>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </DialogContent>
    </Dialog>
  );
}
