import type { RunStatus, ScheduleAlertState, ScheduleNotify } from '@runvey/contracts';

export type AlertInput = {
  // cron: the timetable started it; manual: "Run now" (Ruling R3: never alerts, never moves state).
  trigger: 'cron' | 'manual';
  outcome: RunStatus;
  // Failed runs in a row before this one.
  failuresBefore: number;
  state: ScheduleAlertState;
  notify: ScheduleNotify;
};

export type AlertDecision = { send: 'failed' | 'recovered' | null; state: ScheduleAlertState };

const FAILED: ReadonlySet<RunStatus> = new Set(['failed', 'error']);

// What a finished run of a schedule should send, and the schedule's alert state after it. Once
// when it starts failing (after `afterFailures` in a row) and once when it recovers, not once per
// failed run: that is how alert fatigue starts. every-failure also sends while still failing.
// With no channels the state is still tracked, so adding one later starts from the truth.
export function decideAlert(input: AlertInput): AlertDecision {
  const { state, notify } = input;
  if (input.trigger === 'manual') return { send: null, state };
  const hasChannels = notify.channelIds.length > 0;
  const send = (kind: 'failed' | 'recovered') => (hasChannels ? kind : null);

  if (FAILED.has(input.outcome)) {
    const inARow = input.failuresBefore + 1;
    if (state === 'ok') {
      return inARow >= notify.afterFailures
        ? { send: send('failed'), state: 'failing' }
        : { send: null, state: 'ok' };
    }
    return { send: notify.on === 'every-failure' ? send('failed') : null, state: 'failing' };
  }
  if (input.outcome === 'passed') {
    return { send: state === 'failing' ? send('recovered') : null, state: 'ok' };
  }
  return { send: null, state };
}
