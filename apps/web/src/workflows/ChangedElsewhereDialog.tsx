import type { Workflow } from '@runvey/contracts';
import { formatWhen } from '@/lib/format.ts';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/ui/alert-dialog.tsx';
import { Button } from '@/ui/button.tsx';

// Someone else saved the workflow while it was open here. Reload shows their version and drops
// these edits; Overwrite saves these edits on top (theirs stays in History); Cancel keeps editing.
export function ChangedElsewhereDialog({
  latest,
  editingVersion,
  onCancel,
  onReload,
  onOverwrite,
}: {
  latest: Workflow | null;
  editingVersion: number;
  onCancel: () => void;
  onReload: () => void;
  onOverwrite: () => void;
}) {
  const change = latest?.lastChange;
  return (
    <AlertDialog open={latest !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogTitle>Changed elsewhere</AlertDialogTitle>
        <AlertDialogDescription asChild>
          <div className="grid gap-2">
            <p className="text-text">
              {change
                ? `${change.by ?? 'Someone'} saved version ${latest?.version} at ${formatWhen(change.at)}.`
                : `Someone saved version ${latest?.version}.`}
            </p>
            <p>
              You were editing version {editingVersion}. <strong>Reload</strong> shows their version
              and drops your edits. <strong>Overwrite</strong> saves yours as version{' '}
              {(latest?.version ?? editingVersion) + 1}; theirs stays in History.
            </p>
          </div>
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button variant="outline" onClick={onReload}>
            Reload
          </Button>
          <Button onClick={onOverwrite}>Overwrite</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
