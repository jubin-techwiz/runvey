import fs from 'node:fs';
import path from 'node:path';

// The Content Rewriter's answer in e2e runs.
export const REWRITTEN = 'Thanks for trying Runvey. The test provider rewrote this text.';

// What the fake AI provider answers in e2e runs (RUNVEY_AI_FAKE=1, RUNVEY_AI_FAKE_SCRIPT). No
// run ever reaches a real provider. The M4b journey sets these failures up so the answers fit:
// a test of GET /pets that expects 201, and the Sign in click of the recorded sign-in pointed at
// an element that is gone.
export const AI_ANSWERS = {
  'explain-failure': {
    summary: 'GET /pets answered **200**, but the test expects 201.',
    category: 'test',
    evidence: ['The step got status 200.', 'The assertion expects status 201.'],
    fixes: [
      {
        description: 'Expect status 200, which the service has always answered.',
        change: {
          kind: 'assertion',
          stepId: null,
          replaceIndex: 0,
          assertion: { type: 'status', op: 'equals', expected: 200 },
        },
      },
    ],
  },
  'fix-selector': {
    candidates: [
      { selector: '#sign-in', reason: 'The Sign in button has this id on the page.' },
      { selector: '[data-test="sign-in"]', reason: 'Its test attribute.' },
    ],
  },
  // M4c: Ask AI cites the first section search found (the schedules article for the journey's
  // question); the Content Rewriter returns fixed text.
  'help-ask': 'Open **Automation** and choose **New schedule** [1].',
  'content-rewrite': REWRITTEN,
} as const;

export const FIXED_SUMMARY = 'but the test expects 201.';

// Writes the answers where the server reads them; returns the file.
export function writeAiAnswers(dir: string): string {
  const file = path.join(dir, 'ai-answers.json');
  fs.writeFileSync(file, JSON.stringify(AI_ANSWERS));
  return file;
}
