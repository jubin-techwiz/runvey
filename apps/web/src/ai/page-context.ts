import type { AiFeature, AiSubject } from '@runvey/contracts';

// The actions the ✦ panel offers for the page's object. Selector fixes, recording clean-up and
// assertion suggestions live next to the step they change, so they aren't in the panel.
const PAGE_ACTIONS: Partial<Record<AiSubject['kind'], AiFeature[]>> = {
  run: ['explain-failure'],
  workflow: ['review-workflow'],
  api: ['generate-tests'],
};

export const actionsFor = (subject: AiSubject | null): AiFeature[] =>
  subject ? (PAGE_ACTIONS[subject.kind] ?? []) : [];

export const ACTION_LABELS: Partial<Record<AiFeature, string>> = {
  'explain-failure': 'Explain this failure',
  'review-workflow': 'Review this workflow',
  'generate-tests': 'Generate tests',
};
