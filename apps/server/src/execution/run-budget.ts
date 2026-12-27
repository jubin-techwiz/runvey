// Shared by a run and everything nested inside it. Without it a workflow that runs other workflows
// (each running more) multiplies into millions of steps, and a run made only of in-memory steps
// never yields the event loop. Once a limit trips, the whole run winds down.

export type RunLimits = { maxSteps: number; maxDepth: number; maxSeconds: number };
export type BudgetStop = 'steps' | 'time';
export type Clock = { now(): number };

export type RunBudget = {
  readonly maxSteps: number;
  readonly maxDepth: number;
  readonly maxSeconds: number;
  readonly deadline: number;
  used: number;
  stopped: BudgetStop | null;
  // Spends one step. 'ok' to go ahead, otherwise the limit that stopped the run.
  take(): 'ok' | BudgetStop;
  // callers: the workflows on the call stack, the one about to run included.
  depthOk(callers: readonly unknown[]): boolean;
  stopMessage(): string;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function createRunBudget(limits: RunLimits, clock: Clock = Date): RunBudget {
  const budget: RunBudget = {
    ...limits,
    deadline: clock.now() + limits.maxSeconds * 1000,
    used: 0,
    stopped: null,
    take() {
      if (budget.stopped) return budget.stopped;
      budget.used += 1;
      if (budget.used > budget.maxSteps) budget.stopped = 'steps';
      else if (clock.now() > budget.deadline) budget.stopped = 'time';
      return budget.stopped ?? 'ok';
    },
    depthOk: (callers) => callers.length <= budget.maxDepth,
    stopMessage() {
      if (budget.stopped === 'time') {
        const minutes = Math.round((budget.maxSeconds / 60) * 10) / 10;
        return `This run reached its time limit of ${plural(minutes, 'minute')}.`;
      }
      return `This run reached its limit of ${plural(budget.maxSteps, 'step')}.`;
    },
  };
  return budget;
}
