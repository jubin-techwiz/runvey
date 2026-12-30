import type { WorkflowStep } from '@runvey/contracts';
import { type BrowserStepDeps, executeBrowserStep } from '../../browser/browser-step.ts';
import { credentialHostsFor } from '../../security/credential-hosts.ts';
import { protectSecretVariables } from '../../security/secret-interpolation.ts';
import { findUnresolved, interpolate, unresolvedWarning } from '../../util/interpolate.ts';
import { newStep } from '../new-step.ts';
import type { StepHandler } from '../step-registry.ts';

type BrowserStep = Extract<WorkflowStep, { type: 'browser' }>;

// A browser step: its actions and extracts get the run's variables, with secret ones as markers
// that become real values only on the environment's own hosts (see browser/secrets.ts).
export function browserStepHandler(deps: BrowserStepDeps): StepHandler<BrowserStep> {
  return {
    type: 'browser',
    async run(step, ctx, io, index) {
      const who = { id: step.id, name: step.name, type: 'browser' as const };
      if (!io.runId || !io.workspaceId) throw new Error('A browser step needs its run.');

      const scope = ctx.scope();
      const secretNames = ctx.secretScope();
      const { ctx: safe, markers } = protectSecretVariables(scope, (name) => secretNames.has(name));
      const unresolved = findUnresolved(step.browser, safe);
      const env = ctx.env;
      const credentialHosts = env
        ? credentialHostsFor({
            environment: { baseUrl: env.baseUrl, trustedHosts: env.trustedHosts },
            vars: Object.fromEntries(env.variables.map((v) => [v.name, v.value])),
          })
        : undefined;

      const out = await executeBrowserStep(deps, {
        runId: io.runId,
        workspaceId: io.workspaceId,
        signal: io.signal,
        pacing: io.browserPacing,
        op: interpolate(step.browser, safe),
        secrets: { markers, credentialHosts },
        known: ctx.known,
        step: { id: step.id, name: step.name },
      });
      return {
        step: newStep(index, who, out.status, {
          durationMs: out.durationMs,
          browser: out.result,
          extracted: out.extracted,
          warnings: [...unresolvedWarning(unresolved), ...out.warnings],
          error: out.error,
        }),
        extracted: out.extracted,
      };
    },
  };
}
