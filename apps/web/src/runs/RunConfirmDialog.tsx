import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/ui/alert-dialog.tsx';

// Before a request or run goes to a protected environment, name exactly what will happen.
// Cancel comes first, so it has focus: Enter on a reflex does not send.
export function RunConfirmDialog({
  open,
  onOpenChange,
  environment,
  method,
  url,
  verb = 'Run',
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  environment: { name: string } | null;
  // Empty when there is no single request to name (a suite): url then names what runs.
  method: string;
  url: string;
  // "Send" for Try, "Run" for tests.
  verb?: 'Run' | 'Send';
  onConfirm: () => void;
}) {
  const name = environment?.name ?? 'a production environment';
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogTitle className="break-all">
          {method ? `Send ${method} ${url} to ${name}?` : `Run ${url} on ${name}?`}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {environment?.name ?? 'This'} is a protected environment. This{' '}
          {verb === 'Run' ? 'run' : 'request'} uses its real data and credentials.
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            {verb === 'Send' ? `Send to ${name}` : `Run on ${name}`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
