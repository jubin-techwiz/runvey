import type { EnvironmentCheck, EnvironmentGap, TestKind, WorkflowStep } from '@runvey/contracts';
import type { Db } from '../db/client.ts';
import { notFound } from '../errors.ts';
import { DefinitionRepository } from '../repositories/definition-repository.ts';
import { SecretCodec } from '../repositories/secret-codec.ts';
import { SourceRepository, type SourceRow } from '../repositories/source-repository.ts';
import {
  SuiteRepository,
  TestCaseRepository,
  WorkflowRepository,
} from '../repositories/test-repositories.ts';
import type { Keyring } from '../security/encryption.ts';
import type { RunEnvironment } from '../services/environment-service.ts';
import { resolveBaseUrl } from './request-runner.ts';

// What an environment lacks for a test, before it runs (spec §5.5). A warning, so it errs towards
// silence: any name the target can produce anywhere counts as defined, and step order is not
// checked.

const NAME = /\{\{\s*([\w.$-]+)\s*\}\}/g;
const ABSOLUTE = /^[a-z][a-z0-9+.-]*:/i;

type Request = { apiId: string | null; url: string };

// Everything the walk found in the target: its requests, its browser URLs, the names it can
// produce, and the workflow variables and extracts that could hide a web app.
type Walk = {
  requests: Request[];
  browserUrls: string[];
  produced: Set<string>;
  named: { name: string; by: string }[];
};

// Names used in a URL, by their first segment: {{order.id}} reads order.
const namesIn = (url: string) =>
  [...url.matchAll(NAME)]
    .map((m) => (m[1] as string).split('.')[0] as string)
    .filter((n) => n !== '' && !n.startsWith('$'));

// The URLs a browser step visits or waits for.
function browserUrls(step: Extract<WorkflowStep, { type: 'browser' }>): string[] {
  const out: string[] = [];
  const visit = (v: unknown, key?: string) => {
    if (typeof v === 'string') {
      if (key === 'url' || key === 'urlContains') out.push(v);
    } else if (Array.isArray(v)) for (const x of v) visit(x);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) visit(x, k);
  };
  visit(step.browser);
  return out;
}

export class EnvironmentChecker {
  private readonly testCases: TestCaseRepository;
  private readonly workflows: WorkflowRepository;
  private readonly suites: SuiteRepository;
  private readonly definitions: DefinitionRepository;
  private readonly sources: SourceRepository;

  constructor(deps: { db: Db; keyring: Keyring }) {
    this.testCases = new TestCaseRepository(deps.db);
    this.workflows = new WorkflowRepository(deps.db);
    this.suites = new SuiteRepository(deps.db);
    this.definitions = new DefinitionRepository(deps.db);
    this.sources = new SourceRepository(deps.db, new SecretCodec(deps.keyring));
  }

  async check(
    target: { kind: TestKind; id: string },
    env: RunEnvironment | undefined,
    inputs: readonly string[] = [],
  ): Promise<EnvironmentCheck> {
    const walk: Walk = { requests: [], browserUrls: [], produced: new Set(inputs), named: [] };
    await this.walkTarget(target, walk);
    const sourceOf = await this.sourcesFor(walk.requests);
    return { gaps: gapsFor(walk, env, sourceOf) };
  }

  private async walkTarget(target: { kind: TestKind; id: string }, walk: Walk): Promise<void> {
    const seen = new Set<string>();
    if (target.kind === 'test-case') {
      if (!(await this.walkTestCase(target.id, walk))) throw notFound('No such test.');
    } else if (target.kind === 'workflow') {
      if (!(await this.walkWorkflow(target.id, walk, seen))) throw notFound('No such test.');
    } else {
      const suite = await this.suites.findById(target.id);
      if (!suite) throw notFound('No such test.');
      const cases = new Set<string>();
      for (const m of suite.members) {
        if (m.kind === 'workflow') await this.walkWorkflow(m.id, walk, seen);
        else if (!cases.has(m.id)) {
          cases.add(m.id);
          await this.walkTestCase(m.id, walk);
        }
      }
    }
  }

  private async walkTestCase(id: string, walk: Walk): Promise<boolean> {
    const tc = await this.testCases.findById(id);
    if (!tc) return false;
    walk.requests.push({ apiId: tc.apiId, url: tc.request.url });
    return true;
  }

  // Each workflow once, so a workflow that calls itself (or one that calls it back) ends.
  private async walkWorkflow(id: string, walk: Walk, seen: Set<string>): Promise<boolean> {
    if (seen.has(id)) return true;
    seen.add(id);
    const wf = await this.workflows.findById(id);
    if (!wf) return false;
    const produce = (name: string) => {
      walk.produced.add(name);
      walk.named.push({ name, by: wf.name });
    };
    for (const v of wf.variables) produce(v.name);
    for (const step of wf.steps) {
      if (!step.enabled) continue;
      if (step.type === 'api') {
        walk.requests.push({ apiId: step.apiId, url: step.request.url });
        for (const e of step.extracts) produce(e.variable);
      } else if (step.type === 'transform') {
        for (const e of step.extracts) produce(e.variable);
        if (step.transform.op === 'set-variable') {
          for (const v of step.transform.variables) produce(v.name);
        }
      } else if (step.type === 'browser') {
        walk.browserUrls.push(...browserUrls(step));
        for (const e of step.browser.extracts) produce(e.variable);
      } else await this.walkWorkflow(step.workflowId, walk, seen);
    }
    return true;
  }

  // The API behind each request, looked up once per endpoint and once per source.
  private async sourcesFor(requests: readonly Request[]): Promise<Map<string, SourceRow>> {
    const bySource = new Map<string, SourceRow | undefined>();
    const byApi = new Map<string, SourceRow>();
    for (const apiId of new Set(requests.map((r) => r.apiId).filter((a): a is string => !!a))) {
      const def = await this.definitions.findById(apiId);
      if (!def) continue;
      if (!bySource.has(def.sourceId)) {
        bySource.set(def.sourceId, await this.sources.findDecrypted(def.sourceId));
      }
      const source = bySource.get(def.sourceId);
      if (source) byApi.set(apiId, source);
    }
    return byApi;
  }
}

function gapsFor(
  walk: Walk,
  env: RunEnvironment | undefined,
  sourceOf: ReadonlyMap<string, SourceRow>,
): EnvironmentGap[] {
  const noUrl = new Map<string, number>();
  const onFallback = new Map<string, number>();
  const names = new Map<string, number>();
  const defined = new Set(walk.produced);
  for (const v of env?.variables ?? []) defined.add(v.name);
  for (const w of env?.webApps ?? []) defined.add(w.name);
  for (const a of env?.apis ?? []) for (const v of a.variables) defined.add(v.name);
  const countNames = (url: string, own: ReadonlySet<string> = new Set()) => {
    for (const n of namesIn(url)) {
      if (!defined.has(n) && !own.has(n)) names.set(n, (names.get(n) ?? 0) + 1);
    }
  };

  for (const r of walk.requests) {
    const source = r.apiId ? sourceOf.get(r.apiId) : undefined;
    if (env) countNames(r.url, new Set((source?.sourceVariables ?? []).map((v) => v.name)));
    // A full URL, or one that starts with a value ({{shop}}/…), needs no base URL.
    if (!source || ABSOLUTE.test(r.url.trim()) || r.url.trim().startsWith('{{')) continue;
    const { from } = resolveBaseUrl(env, source);
    if (from === 'none') noUrl.set(source.name, (noUrl.get(source.name) ?? 0) + 1);
    if (from === 'fallback') onFallback.set(source.name, (onFallback.get(source.name) ?? 0) + 1);
  }
  if (env) for (const url of walk.browserUrls) countNames(url);

  const byName = (a: string, b: string) => a.localeCompare(b);
  const gaps: EnvironmentGap[] = [...noUrl.keys()]
    .sort(byName)
    .map((apiName) => ({ kind: 'api', apiName, uses: noUrl.get(apiName) ?? 0 }));
  if (!env) return gaps;
  if (onFallback.size > 1) {
    gaps.push({
      kind: 'shared-fallback',
      apiNames: [...onFallback.keys()].sort(byName),
      uses: [...onFallback.values()].reduce((a, b) => a + b, 0),
    });
  }
  for (const name of [...names.keys()].sort(byName)) {
    gaps.push({ kind: 'name', name, uses: names.get(name) ?? 0 });
  }
  const hidden = new Map<string, { name: string; by: string }>();
  for (const w of env.webApps) {
    const by = walk.named.find((n) => n.name.toLowerCase() === w.name.toLowerCase());
    if (by) hidden.set(`${w.name}\n${by.by}`, { name: w.name, by: by.by });
  }
  for (const h of [...hidden.values()].sort((a, b) => byName(a.name, b.name))) {
    gaps.push({ kind: 'hidden-web-app', ...h });
  }
  return gaps;
}

export function checkEnvironment(
  target: { kind: TestKind; id: string },
  env: RunEnvironment | undefined,
  deps: { db: Db; keyring: Keyring },
  inputs: readonly string[] = [],
): Promise<EnvironmentCheck> {
  return new EnvironmentChecker(deps).check(target, env, inputs);
}
