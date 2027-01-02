import fs from 'node:fs';
import { AiFeature, type AiModelInfo } from '@runvey/contracts';
import {
  AiCallError,
  type AiCallInput,
  type AiCallResult,
  type AiProviderClient,
  type AiStreamEvent,
} from './types.ts';

type Control =
  { refuse: true } | { badJson: true } | { timeout: true } | { cutAfter: number; text?: string };
export type FakeReply = string | Record<string, unknown> | Control;

const CONTROL_KEYS = ['refuse', 'badJson', 'timeout', 'hang', 'cutAfter'];
const isControl = (r: FakeReply): r is Control =>
  typeof r === 'object' && CONTROL_KEYS.some((k) => k in r);

const REQUEST = { method: 'GET', url: '/health', pathParams: {}, query: {}, headers: {} };

// What the fake answers when nothing is scripted: a valid proposal for each action.
const DEFAULTS: Record<AiFeature, FakeReply> = {
  chat: 'This is the test assistant. Nothing was sent to an AI provider.',
  'provider-test': 'OK',
  'explain-failure': {
    summary: 'The response status was 500, not the 200 the assertion expects.',
    category: 'app',
    evidence: ['The step got status 500.'],
    fixes: [{ description: 'Check the service logs for the failing request.' }],
  },
  'fix-selector': {
    candidates: [
      { selector: 'button[type="submit"]', reason: 'The only submit button on the page.' },
    ],
  },
  'improve-recording': { edits: [] },
  'review-workflow': { findings: [] },
  'generate-tests': {
    drafts: [
      {
        name: 'Health check answers 200',
        request: REQUEST,
        assertions: [{ type: 'status', op: 'equals', expected: 200 }],
      },
    ],
  },
  'suggest-assertions': { assertions: [] },
  'help-ask': 'Open **Automation** and choose **New schedule** [1].',
  'content-rewrite': 'This is the rewritten text from the test provider.',
};

const tokens = (s: string) => Math.ceil(s.length / 4);

export type FakeAnswers = Partial<Record<AiFeature, FakeReply>>;

// The answers an e2e run scripts (RUNVEY_AI_FAKE_SCRIPT): a JSON object of feature to answer.
export function loadFakeAnswers(file: string): FakeAnswers {
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new Error(`${file} must hold a JSON object of feature to answer.`);
  for (const key of Object.keys(parsed))
    if (!AiFeature.safeParse(key).success) throw new Error(`${file}: ${key} is not an AI feature.`);
  return parsed as FakeAnswers;
}

// A provider for tests and e2e runs (RUNVEY_AI_FAKE=1): it answers from a script, records what it
// was sent, and never touches the network. The server refuses to start with it in production.
export class FakeProvider implements AiProviderClient {
  private readonly scripts = new Map<AiFeature, FakeReply[]>();
  lastInput: AiCallInput | undefined;
  calls = 0;
  // Set when a call was aborted by its signal (a hang reply waits for that).
  aborted = false;

  // Answers that replace the built-in ones, for every call of their feature.
  private readonly answers: FakeAnswers;
  constructor(answers: FakeAnswers = {}) {
    this.answers = answers;
  }

  // Queues one answer for the feature's next call.
  script(feature: AiFeature, reply: FakeReply): void {
    this.scripts.set(feature, [...(this.scripts.get(feature) ?? []), reply]);
  }

  reset(): void {
    this.scripts.clear();
    this.lastInput = undefined;
    this.calls = 0;
    this.aborted = false;
  }

  private next(input: AiCallInput): FakeReply {
    this.lastInput = input;
    this.calls++;
    const feature = input.feature ?? 'chat';
    const queued = this.scripts.get(feature);
    return queued?.length
      ? (queued.shift() as FakeReply)
      : (this.answers[feature] ?? DEFAULTS[feature]);
  }

  private usage(input: AiCallInput, text: string): AiCallResult {
    const sent = input.system + input.messages.map((m) => m.content).join('');
    return { text, inputTokens: tokens(sent), outputTokens: tokens(text), cachedInputTokens: 0 };
  }

  async complete(input: AiCallInput): Promise<AiCallResult> {
    let done: AiCallResult | undefined;
    for await (const ev of this.stream(input)) if ('done' in ev) done = ev.done;
    return done as AiCallResult;
  }

  async *stream(input: AiCallInput): AsyncIterable<AiStreamEvent> {
    const reply = this.next(input);
    if (isControl(reply)) {
      if ('refuse' in reply)
        throw new AiCallError('ai_refused', 'The model declined this request.');
      if ('timeout' in reply)
        throw new AiCallError('ai_timeout', 'The AI provider did not answer in time.');
      if ('hang' in reply) {
        yield { delta: 'Thinking' };
        await new Promise<never>((_ok, fail) => {
          const stop = () => {
            this.aborted = true;
            fail(new DOMException('The call was aborted.', 'AbortError'));
          };
          if (input.signal?.aborted) stop();
          input.signal?.addEventListener('abort', stop, { once: true });
        });
      }
      if ('badJson' in reply) {
        yield { done: this.usage(input, '{"summary": "cut off') };
        return;
      }
      const text = reply.text ?? String(DEFAULTS.chat);
      yield { delta: text.slice(0, reply.cutAfter) };
      throw new AiCallError('ai_provider_error', 'The connection closed mid-answer.', 502);
    }
    const text = typeof reply === 'string' ? reply : JSON.stringify(reply);
    for (const part of text.match(/\S+\s*|\s+/g) ?? []) yield { delta: part };
    yield { done: this.usage(input, text) };
  }

  async listModels(): Promise<AiModelInfo[]> {
    return [
      {
        id: 'fake-model',
        name: 'Fake model',
        contextWindow: 32_000,
        maxOutput: 4_000,
        price: 'free',
        inputs: ['text'],
        details: 'Scripted answers, no network',
        kind: 'chat',
        structuredOutput: true,
      },
    ];
  }
}
