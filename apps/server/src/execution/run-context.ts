import { KnownSecrets } from '../security/known-secrets.ts';
import { isSecretVariable } from '../security/secret-fields.ts';
import type { RunEnvironment } from '../services/environment-service.ts';

export type Caller = { id: string; name: string };
type NamedValue = { name: string; value: string };

export type RunContextInput = {
  env: RunEnvironment | undefined;
  workflowVars?: NamedValue[];
  runtimeVars?: Record<string, string>;
  callers?: Caller[];
};

// Later layers win.
export function withLayers(
  ...layers: Array<Record<string, string> | undefined>
): Record<string, string> {
  return Object.assign({}, ...layers.map((l) => l ?? {}));
}

const asRecord = (list: NamedValue[] = []) =>
  Object.fromEntries(list.map((v) => [v.name, v.value]));

// What a run's steps share. The source's and environment's variables are applied per request by
// RequestRunner (so each record's credentials go only to its own hosts); `vars` holds the layers
// above them: workflow variables, then run-time variables, then extracts as steps run.
// What a failed run keeps to be continued later: the run-time variables it was started with and
// the values its steps had extracted, with the names of the secret ones. Environment and workflow
// variables aren't in it: a resume reads them fresh.
export type ResumeState = {
  runtime: Record<string, string>;
  extracted: Record<string, string>;
  secretNames: string[];
};

type RunContextParts = {
  env: RunEnvironment | undefined;
  vars: Record<string, string>;
  runtime?: Record<string, string>;
  secretNames: Set<string>;
  callers: Caller[];
  known: KnownSecrets;
};

export class RunContext {
  readonly env: RunEnvironment | undefined;
  readonly vars: Record<string, string>;
  // Names in vars whose values came from a secret (a transform of one, or a response that gave one
  // back): they stay masked and host-bound.
  readonly secretNames: Set<string>;
  // The workflows on the call stack, outermost first.
  readonly callers: Caller[];
  // Every secret value this run could have used, for masking what it stores and streams.
  readonly known: KnownSecrets;
  // Names a step of this context set, so a nested workflow can hand them back.
  readonly assigned = new Set<string>();
  // The run-time variables the run started with.
  readonly runtime: Record<string, string>;

  constructor(parts: RunContextParts) {
    this.env = parts.env;
    this.vars = parts.vars;
    this.runtime = parts.runtime ?? {};
    this.secretNames = parts.secretNames;
    this.callers = parts.callers;
    this.known = parts.known;
  }

  // A copy for a nested workflow: its own variables are defaults under the caller's values.
  child(workflowVars: NamedValue[], caller: Caller): RunContext {
    return new RunContext({
      env: this.env,
      vars: withLayers(asRecord(workflowVars), this.vars),
      secretNames: new Set(this.secretNames),
      callers: [...this.callers, caller],
      known: this.known,
    });
  }

  // Every value a transform may read: the environment's (its web apps among them), then this
  // context's.
  scope(): Record<string, string> {
    const webApps = Object.fromEntries((this.env?.webApps ?? []).map((w) => [w.name, w.url]));
    return withLayers(asRecord(this.env?.variables), webApps, this.vars);
  }

  // The names in scope() whose values are secret.
  secretScope(): Set<string> {
    const names = new Set(this.secretNames);
    for (const v of this.env?.variables ?? []) {
      if (isSecretVariable(v) && !Object.hasOwn(this.vars, v.name)) names.add(v.name);
    }
    return names;
  }

  snapshot(): ResumeState {
    const names = [...this.assigned];
    return {
      runtime: { ...this.runtime },
      extracted: Object.fromEntries(names.map((n) => [n, this.vars[n] as string])),
      secretNames: names.filter((n) => this.secretNames.has(n)),
    };
  }

  // Records a value a step produced. A secret one is registered for masking.
  assign(name: string, value: string, secret: boolean): void {
    this.vars[name] = value;
    this.assigned.add(name);
    if (secret) {
      this.secretNames.add(name);
      this.known.registerDeclared([value]);
    } else this.secretNames.delete(name);
  }
}

export function createRunContext(input: RunContextInput): RunContext {
  const known = new KnownSecrets();
  known.registerDeclared((input.env?.variables ?? []).filter(isSecretVariable).map((v) => v.value));
  return new RunContext({
    env: input.env,
    vars: withLayers(asRecord(input.workflowVars), input.runtimeVars),
    runtime: { ...input.runtimeVars },
    secretNames: new Set(),
    callers: input.callers ?? [],
    known,
  });
}
