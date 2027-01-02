import { qaApi } from '../fixtures/runvey-api.ts';
import { startWebhookReceiver } from '../fixtures/webhook-receiver.ts';
import { expect, test } from '../fixtures.ts';
import { readState } from '../state.ts';

// Spec §8's real-time check, nightly only: a schedule due every minute fires on its own clock,
// its run fails, and the channel hears about it exactly once. The M2 journey left a test case
// that fails (it expects a pet named Rexx); the M1 journey left environment Local.

test('a schedule fires on time, fails, and alerts once', async ({ request }) => {
  test.setTimeout(240_000);
  const receiver = await startWebhookReceiver();
  const { call } = await qaApi(request);
  let scheduleId: string | null = null;
  try {
    const envs = await call<{ environments: Array<{ id: string; name: string }> }>(
      'GET',
      '/environments',
    );
    const local = envs.environments.find((e) => e.name === 'Local');
    const channel = await call<{ id: string }>('POST', '/alert-channels', {
      type: 'webhook',
      name: 'Nightly receiver',
      webhook: { url: receiver.url, format: 'generic' },
    });
    const schedule = await call<{ id: string }>('POST', '/schedules', {
      name: 'Every minute',
      target: { kind: 'test-case', id: readState().testId },
      environmentId: local?.id ?? null,
      cron: '* * * * *',
      timezone: 'UTC',
      notify: { channelIds: [channel.id], on: 'state-change', afterFailures: 1 },
    });
    scheduleId = schedule.id;

    // One real fire: at most 60 s to the next minute, plus the tick and the run.
    await expect
      .poll(() => receiver.received.filter((r) => r.event === 'schedule.failed').length, {
        timeout: 150_000,
        intervals: [2_000],
      })
      .toBe(1);
    const runs = await call<{ runs: Array<{ status: string; trigger: { type: string } }> }>(
      'GET',
      `/runs?trigger=schedule&triggerRefId=${schedule.id}`,
    );
    expect(runs.runs.length).toBeGreaterThanOrEqual(1);
    expect(runs.runs.every((r) => r.trigger.type === 'schedule')).toBe(true);
    expect(runs.runs.at(-1)?.status).toBe('failed');
    // State-change alerts: a second failure, if one fired meanwhile, tells nobody again.
    expect(receiver.received.filter((r) => r.event === 'schedule.failed')).toHaveLength(1);
  } finally {
    if (scheduleId) await call('DELETE', `/schedules/${scheduleId}`).catch(() => undefined);
    await receiver.close();
  }
});
