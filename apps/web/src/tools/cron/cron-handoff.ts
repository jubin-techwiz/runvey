import { useEffect, useRef } from 'react';

// How Cron Studio hands an expression to a schedule form, in memory only.
// - A schedule form on screen (under the dialog) registers a receiver and gets it at once.
// - Otherwise the pick waits here and the new-schedule form starts with it.
export type CronPick = { expr: string; zone: string };

let receiver: ((pick: CronPick) => void) | null = null;
let pending: CronPick | null = null;

export function useCronReceiver(receive: (pick: CronPick) => void) {
  const latest = useRef(receive);
  latest.current = receive;
  useEffect(() => {
    const fn = (pick: CronPick) => latest.current(pick);
    receiver = fn;
    return () => {
      if (receiver === fn) receiver = null;
    };
  }, []);
}

// True when a form on screen took it; false when it waits for the next new-schedule form.
export function sendToSchedule(pick: CronPick): boolean {
  if (receiver) {
    receiver(pick);
    return true;
  }
  pending = pick;
  return false;
}

// Read during render (safe to call twice); cleared once the form has mounted.
export const peekPendingCron = (): CronPick | null => pending;
export function clearPendingCron() {
  pending = null;
}
