import { createHash } from 'node:crypto';
import {
  AI_PROPOSALS,
  type AiActionName,
  type AiActionRequest,
  type AiActionResponse,
  type AiFeature,
} from '@runvey/contracts';
import type { z } from 'zod';
import type { Db } from '../db/client.ts';
import { AiResultRepository } from '../repositories/ai-result-repository.ts';
import type { ContextDeps } from './contexts/deps.ts';
import { explainFailureContext } from './contexts/explain-failure.ts';
import { fixSelectorContext } from './contexts/fix-selector.ts';
import { type BuiltContext, DROPPED_WARNING } from './contexts/format.ts';
import { generateTestsContext } from './contexts/generate-tests.ts';
import { improveRecordingContext } from './contexts/improve-recording.ts';
import { reviewWorkflowContext } from './contexts/review-workflow.ts';
import { suggestAssertionsContext } from './contexts/suggest-assertions.ts';
import { EXPLAIN_FAILURE_PROMPT } from './prompts/explain-failure.ts';
import { FIX_SELECTOR_PROMPT } from './prompts/fix-selector.ts';
import { GENERATE_TESTS_PROMPT } from './prompts/generate-tests.ts';
import { IMPROVE_RECORDING_PROMPT } from './prompts/improve-recording.ts';
import { REVIEW_WORKFLOW_PROMPT } from './prompts/review-workflow.ts';
import { SUGGEST_ASSERTIONS_PROMPT } from './prompts/suggest-assertions.ts';
import type { AiRunner } from './run-ai.ts';

type Subject<A extends AiActionName> = Extract<AiActionRequest, { action: A }>['subject'];
type Action<A extends AiActionName> = {
  system: string;
  build: (
    deps: ContextDeps,
    subject: Subject<A>,
  ) => Promise<BuiltContext<z.infer<(typeof AI_PROPOSALS)[A]>>>;
};

// The six actions: each one's frozen prompt and context builder. The feature name is the action's.
export const ACTIONS: { [A in AiActionName]: Action<A> } = {
  'explain-failure': { system: EXPLAIN_FAILURE_PROMPT, build: explainFailureContext },
  'fix-selector': { system: FIX_SELECTOR_PROMPT, build: fixSelectorContext },
  'improve-recording': { system: IMPROVE_RECORDING_PROMPT, build: improveRecordingContext },
  'review-workflow': { system: REVIEW_WORKFLOW_PROMPT, build: reviewWorkflowContext },
  'generate-tests': { system: GENERATE_TESTS_PROMPT, build: generateTestsContext },
  'suggest-assertions': { system: SUGGEST_ASSERTIONS_PROMPT, build: suggestAssertionsContext },
};

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

// Runs one action: builds its context, reuses a stored result for the same redacted input unless
// asked for a fresh one, and otherwise calls the model, drops suggestions that point at nothing,
// and stores the result. It never writes tests, workflows or environments.
export class AiActionService {
  private readonly results: AiResultRepository;
  private readonly deps: ContextDeps & { runner: AiRunner };

  constructor(deps: ContextDeps & { runner: AiRunner; db: Db }) {
    this.deps = deps;
    this.results = new AiResultRepository(deps.db);
  }

  async run(
    workspaceId: string,
    userId: string | null,
    req: AiActionRequest,
  ): Promise<AiActionResponse> {
    const feature: AiFeature = req.action;
    const action = ACTIONS[req.action] as Action<AiActionName>;
    const built = await action.build(this.deps, req.subject as never);
    const prepared = await this.deps.runner.prepare(workspaceId, action.system, built.extraSecrets);
    const inputHash = sha256(`${prepared.system}\n${prepared.redact(built.context)}`);
    if (!req.fresh) {
      const stored = await this.results.find(
        workspaceId,
        feature,
        built.subjectKind,
        built.subjectId,
        inputHash,
      );
      if (stored) {
        return {
          resultId: stored.id,
          feature,
          proposal: stored.proposal,
          warnings: [],
          usage: { inputTokens: 0, outputTokens: 0 },
          cached: true,
          model: stored.model,
          createdAt: stored.createdAt.toISOString(),
        };
      }
    }
    const out = await this.deps.runner.run({
      workspaceId,
      userId,
      feature,
      system: action.system,
      context: built.context,
      schema: AI_PROPOSALS[req.action] as z.ZodType<unknown>,
      prepared,
    });
    const checked = built.check
      ? built.check(out.value as never)
      : { proposal: out.value, dropped: 0 };
    const saved = await this.results.save({
      workspaceId,
      feature,
      subjectKind: built.subjectKind,
      subjectId: built.subjectId,
      inputHash,
      proposal: checked.proposal,
      model: out.model,
      createdBy: userId,
    });
    return {
      resultId: saved.id,
      feature,
      proposal: checked.proposal,
      warnings: checked.dropped > 0 ? [DROPPED_WARNING] : [],
      usage: out.usage,
      cached: false,
      model: out.model,
      createdAt: saved.createdAt.toISOString(),
    };
  }
}
