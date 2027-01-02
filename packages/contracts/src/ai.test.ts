import { describe, expect, it } from 'vitest';
import {
  AI_EFFORT,
  AI_ERROR_MESSAGES,
  AiActionRequest,
  CreateAiProviderRequest,
  ExplainProposal,
  FixSelectorProposal,
  GenerateTestsProposal,
  ImproveRecordingProposal,
  PRESETS,
  providerJsonSchema,
} from './ai.ts';

const explain = {
  summary: 'The total is a number now.',
  category: 'test',
  evidence: ['"total": 42'],
  fixes: [{ description: 'Compare with 42.' }],
};

type Json = { [k: string]: unknown };
function objects(node: unknown, out: Json[] = []): Json[] {
  if (Array.isArray(node)) for (const n of node) objects(n, out);
  else if (node && typeof node === 'object') {
    const o = node as Json;
    if (o.type === 'object') out.push(o);
    for (const v of Object.values(o)) objects(v, out);
  }
  return out;
}

describe('AI contracts', () => {
  it('an explanation with an unknown category or an extra key is refused', () => {
    expect(ExplainProposal.safeParse(explain).success).toBe(true);
    expect(ExplainProposal.safeParse({ ...explain, category: 'cosmic' }).success).toBe(false);
    expect(ExplainProposal.safeParse({ ...explain, mood: 'calm' }).success).toBe(false);
  });

  it('fix-selector proposals hold 1 to 3 candidates', () => {
    const c = { selector: 'role=button[name="Buy"]', reason: 'Its name.' };
    expect(FixSelectorProposal.safeParse({ candidates: [] }).success).toBe(false);
    expect(FixSelectorProposal.safeParse({ candidates: [c, c, c, c] }).success).toBe(false);
    expect(FixSelectorProposal.safeParse({ candidates: [c] }).success).toBe(true);
  });

  it('recording edits add only wait actions', () => {
    const ok = {
      edits: [
        {
          kind: 'add-action',
          after: 2,
          action: { type: 'waitForSelector', selector: 'h1' },
          why: 'w',
        },
      ],
    };
    const bad = {
      edits: [
        { kind: 'add-action', after: 2, action: { type: 'evaluate', script: 'x' }, why: 'w' },
      ],
    };
    expect(ImproveRecordingProposal.safeParse(ok).success).toBe(true);
    expect(ImproveRecordingProposal.safeParse(bad).success).toBe(false);
  });

  it('keeps the error copy from the spec', () => {
    expect(AI_ERROR_MESSAGES.ai_not_configured).toBe(
      "AI isn't set up. An instance admin can add a provider in Settings → AI.",
    );
    expect(AI_ERROR_MESSAGES.ai_refused).toBe('The model declined this request.');
    expect(AI_EFFORT['explain-failure']).toBe('medium');
    expect(AI_EFFORT.chat).toBe('low');
    expect(AI_EFFORT['review-workflow']).toBe('high');
  });

  it('a provider that needs a key is refused without one', () => {
    const base = { label: 'Claude', model: 'claude-opus-5-5' };
    expect(CreateAiProviderRequest.safeParse({ ...base, preset: 'anthropic' }).success).toBe(false);
    expect(
      CreateAiProviderRequest.safeParse({ ...base, preset: 'anthropic', apiKey: 'k-123456' })
        .success,
    ).toBe(true);
    expect(CreateAiProviderRequest.safeParse({ ...base, preset: 'ollama' }).success).toBe(true);
    expect(PRESETS.ollama.keyRequired).toBe(false);
    expect(PRESETS.anthropic.adapter).toBe('anthropic');
  });

  it('a custom provider needs a base URL', () => {
    const base = { label: 'Mine', model: 'm', preset: 'custom' };
    expect(CreateAiProviderRequest.safeParse(base).success).toBe(false);
    expect(
      CreateAiProviderRequest.safeParse({ ...base, baseUrl: 'http://vllm.local:8000/v1' }).success,
    ).toBe(true);
  });

  it('provider JSON schemas close every object', () => {
    const schema = providerJsonSchema(ExplainProposal);
    const all = objects(schema);
    expect(all.length).toBeGreaterThan(2);
    for (const o of all) expect(o.additionalProperties).toBe(false);
  });

  it('provider JSON schemas keep a map a map', () => {
    const schema = providerJsonSchema(GenerateTestsProposal) as {
      $defs: Record<string, { properties: Record<string, Record<string, unknown>> }>;
    };
    const headers = schema.$defs.RequestSpec?.properties.headers;
    expect(headers?.additionalProperties).toMatchObject({ type: 'string' });
  });

  it('an action request names its subject by id', () => {
    expect(
      AiActionRequest.safeParse({
        action: 'explain-failure',
        subject: { runId: 'r1', stepIndex: 2 },
      }).success,
    ).toBe(true);
    expect(
      AiActionRequest.safeParse({ action: 'explain-failure', subject: { workflowId: 'w1' } })
        .success,
    ).toBe(false);
  });
});
