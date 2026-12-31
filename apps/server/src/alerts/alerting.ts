import type { RunAlert } from '@runvey/contracts';
import type { Logger } from 'pino';
import type { Db } from '../db/client.ts';
import {
  AlertChannelRepository,
  type AlertChannelRow,
} from '../repositories/alert-channel-repository.ts';
import { RunRepository, type RunRow } from '../repositories/run-repository.ts';
import { ScheduleRepository, type ScheduleRow } from '../repositories/schedule-repository.ts';
import type { Keyring } from '../security/encryption.ts';
import type { NetGuard } from '../security/net-guard.ts';
import { channelWithSecret } from './channel-service.ts';
import { decideAlert } from './decide.ts';
import type { AlertMessage } from './formats.ts';
import type { Mailer } from './mailer.ts';
import { safeError, sendAlert } from './send.ts';

export type AlertDeliveryOptions = { timeoutMs?: number; retryDelaysMs?: number[] };

// Alerts for a schedule's finished runs. The decision and the schedule's alert state are saved
// before the scheduler moves on; sending happens afterwards, never awaited by the scheduler, so a
// slow or hanging webhook can't delay the next run. What each channel answered is recorded on the
// run that caused the alert, and only there.
export class ScheduleAlerts {
  private readonly schedules: ScheduleRepository;
  private readonly channels: AlertChannelRepository;
  private readonly runs: RunRepository;
  private readonly keyring: Keyring;
  private readonly netGuard: NetGuard;
  private readonly mailer: Mailer;
  private readonly publicUrl: string | undefined;
  private readonly now: () => Date;
  private readonly logger: Logger | undefined;
  private readonly delivery: AlertDeliveryOptions;
  private readonly sending = new Set<Promise<void>>();

  constructor(deps: {
    db: Db;
    keyring: Keyring;
    netGuard: NetGuard;
    mailer: Mailer;
    publicUrl?: string | undefined;
    now?: () => Date;
    logger?: Logger;
    delivery?: AlertDeliveryOptions;
  }) {
    this.schedules = new ScheduleRepository(deps.db);
    this.channels = new AlertChannelRepository(deps.db);
    this.runs = new RunRepository(deps.db);
    this.keyring = deps.keyring;
    this.netGuard = deps.netGuard;
    this.mailer = deps.mailer;
    this.publicUrl = deps.publicUrl?.replace(/\/+$/, '');
    this.now = deps.now ?? (() => new Date());
    this.logger = deps.logger;
    this.delivery = deps.delivery ?? {};
  }

  // The scheduler's onRunFinished, inside the run's workspace. `failuresBefore` is the count
  // before this run; the schedule is read fresh, so an edit made during the run is honoured.
  async runFinished(recorded: ScheduleRow, run: RunRow, failuresBefore: number): Promise<void> {
    const schedule = await this.schedules.findById(recorded.id);
    if (!schedule) return;
    const decision = decideAlert({
      trigger: run.startedBy === null ? 'cron' : 'manual',
      outcome: run.status,
      failuresBefore,
      state: schedule.alertState,
      notify: {
        channelIds: schedule.notifyChannelIds,
        on: schedule.notifyOn,
        afterFailures: schedule.notifyAfterFailures,
      },
    });
    if (decision.state !== schedule.alertState) {
      await this.schedules.setAlertState(schedule.id, decision.state);
    }
    if (!decision.send) return;
    const channels = (await this.channels.findByIds(schedule.notifyChannelIds)).filter(
      (c) => c.enabled,
    );
    if (channels.length === 0) return;
    const message = this.message(decision.send, schedule, run, failuresBefore);
    const job = this.deliver(channels, message, run.id)
      .catch((err: unknown) =>
        this.logger?.error({ err, runId: run.id }, "could not record a run's alerts"),
      )
      .finally(() => this.sending.delete(job));
    this.sending.add(job);
  }

  // Resolves once every alert being sent has been recorded (for tests and shutdown).
  async idle(): Promise<void> {
    while (this.sending.size > 0) await Promise.allSettled([...this.sending]);
  }

  private async deliver(
    channels: AlertChannelRow[],
    message: AlertMessage,
    runId: string,
  ): Promise<void> {
    const kind: RunAlert['kind'] = message.kind === 'recovered' ? 'recovered' : 'failed';
    const results = await Promise.all(
      channels.map(async (row): Promise<RunAlert> => {
        const base = { channelId: row.id, channelName: row.name, kind };
        try {
          await sendAlert(channelWithSecret(row, this.keyring), message, {
            netGuard: this.netGuard,
            mailer: this.mailer,
            now: this.now,
            ...this.delivery,
          });
          return { ...base, ok: true, at: this.now().toISOString() };
        } catch (err) {
          const error = safeError(err);
          this.logger?.warn({ runId, channelId: row.id, error }, 'an alert was not delivered');
          return { ...base, ok: false, error, at: this.now().toISOString() };
        }
      }),
    );
    await this.runs.appendAlerts(runId, results);
  }

  private message(
    kind: 'failed' | 'recovered',
    schedule: ScheduleRow,
    run: RunRow,
    failuresBefore: number,
  ): AlertMessage {
    return {
      kind,
      scheduleId: schedule.id,
      runId: run.id,
      scheduleName: schedule.name,
      targetName: run.refName,
      environmentName: run.environment?.name ?? null,
      result: { passed: run.counts.passed, total: run.counts.total },
      durationMs: run.durationMs,
      at: (run.finishedAt ?? run.createdAt).toISOString(),
      timezone: schedule.timezone,
      // The run's masked one-line failure, never a request or response body.
      failure: run.failure?.message ?? null,
      streak: kind === 'failed' ? failuresBefore + 1 : failuresBefore,
      links: this.publicUrl
        ? {
            run: `${this.publicUrl}/runs/${run.id}`,
            schedule: `${this.publicUrl}/automation/schedules/${schedule.id}`,
          }
        : null,
    };
  }
}
