import type request from 'supertest';
import type { Scheduler } from '../../src/execution/scheduler.ts';

type Agent = ReturnType<typeof request.agent>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A run's row turns final before the scheduler hears that it finished. This delays what the
// scheduler hears and counts it, so a test's wait must cover that gap instead of racing it.
export function hearFinishedRuns(scheduler: Scheduler, delayMs = 50): ReadonlySet<string> {
  const heard = new Set<string>();
  const hear = scheduler.runFinished.bind(scheduler);
  scheduler.runFinished = (run) => {
    setTimeout(() => {
      heard.add(run.id);
      hear(run);
    }, delayMs);
  };
  return heard;
}

// Every scheduled run has ended, the scheduler has heard about each one, and it has recorded them.
export async function scheduledRunsSettled(
  agent: Agent,
  scheduler: Scheduler,
  heard: ReadonlySet<string>,
): Promise<void> {
  for (let i = 0; i < 300; i++) {
    const active = await agent.get('/api/runs').query({ status: 'queued,running' });
    const scheduled = await agent.get('/api/runs').query({ trigger: 'schedule', pageSize: 100 });
    if (active.status !== 200 || scheduled.status !== 200) break;
    // Pruned runs were heard before they went, so every run still listed must have been heard.
    const runs = scheduled.body.runs as Array<{ id: string }>;
    if (active.body.total === 0 && runs.every((r) => heard.has(r.id))) break;
    await sleep(10);
  }
  await scheduler.idle();
}
