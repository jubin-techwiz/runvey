import { type Schedule, StartedRun } from '@runvey/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/api/client.ts';
import { useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { toast } from '@/components/Toaster.tsx';
import { isProductionConfirm } from '@/runs/start-run.ts';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/ui/alert-dialog.tsx';
import { updateSchedule } from './schedule-api.ts';

function useRefreshSchedules() {
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  return (id: string) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['schedules', workspaceId] }),
      queryClient.invalidateQueries({ queryKey: ['schedule', workspaceId, id] }),
      queryClient.invalidateQueries({ queryKey: ['runs', workspaceId] }),
    ]);
}

// Pause or turn on a schedule. Turning one on that runs on a protected environment needs the
// same confirmation as saving it, so the server's 409 opens a dialog: render `dialog`.
export function useToggleSchedule() {
  const workspaceId = useCurrentWorkspaceId();
  const refresh = useRefreshSchedules();
  const [confirming, setConfirming] = useState<Schedule | null>(null);
  const mutation = useMutation({
    mutationFn: ({ s, confirm }: { s: Schedule; confirm: boolean }) =>
      updateSchedule(workspaceId, s.id, {
        enabled: !s.enabled,
        ...(confirm ? { confirmProduction: true } : {}),
      }),
    onSuccess: (saved) => refresh(saved.id),
    onError: (err, { s }) => {
      if (isProductionConfirm(err)) setConfirming(s);
      else toast(formErrorMessage(err));
    },
  });
  const dialog = (
    <AlertDialog open={confirming !== null} onOpenChange={(o) => !o && setConfirming(null)}>
      <AlertDialogContent>
        <AlertDialogTitle>Turn this schedule on for production?</AlertDialogTitle>
        <AlertDialogDescription>
          {confirming?.name} runs on a protected environment, with nobody watching. Its runs use
          that environment's real data and credentials.
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => confirming && mutation.mutate({ s: confirming, confirm: true })}
          >
            Turn on
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return {
    toggle: (s: Schedule) => mutation.mutate({ s, confirm: false }),
    pending: mutation.isPending,
    dialog,
  };
}

// Run a schedule once now (a manual run: it never alerts). onError gets the server's reason,
// such as the busy message; by default it is a toast.
export function useRunNow(onError: (message: string) => void = toast) {
  const workspaceId = useCurrentWorkspaceId();
  const refresh = useRefreshSchedules();
  const mutation = useMutation({
    mutationFn: (s: Schedule) =>
      api('POST', `/schedules/${encodeURIComponent(s.id)}/run`, {
        schema: StartedRun,
        workspaceId,
      }),
    onSuccess: (_run, s) => {
      toast(`Started a run. It's labelled Scheduled · ${s.name} and sends no alerts.`);
      void refresh(s.id);
    },
    onError: (err) => onError(formErrorMessage(err)),
  });
  return { runNow: (s: Schedule) => mutation.mutate(s), pending: mutation.isPending };
}
