import type { RecordingReview } from '@runvey/contracts';
import { describe, expect, it } from 'vitest';
import { REVIEW } from '@/test/recording-fixtures.ts';
import {
  aiSuggestionsStale,
  applyImproveEdit,
  bakedDraft,
  initReview,
  type ReviewState,
  reviewReducer,
} from './review-state.ts';

const ACTIONS = [
  { type: 'navigate', url: 'https://shop.example/' },
  { type: 'fill', selector: '#email', value: 'p' },
  { type: 'fill', selector: '#email', value: 'pat@example.com' },
  { type: 'click', selector: 'role=button[name="Go"]' },
];

function sentState(): { s: ReviewState; sent: ReturnType<typeof bakedDraft>['actions'] } {
  const review = {
    ...REVIEW,
    variables: [],
    extracts: [],
    assertions: [],
    step: { ...REVIEW.step, browser: { ...REVIEW.step.browser, actions: ACTIONS } },
  } as unknown as RecordingReview;
  const fresh = initReview(review, 'https://shop.example/');
  const sent = bakedDraft(fresh).actions;
  return { s: reviewReducer(fresh, { type: 'aiSent', sent }), sent };
}
const actionsOf = (s: ReviewState) => bakedDraft(s).actions.map((a) => a.action);
const why = 'Because.';

describe('AI edits to a recording', () => {
  it('remove drops the actions', () => {
    const { s } = sentState();
    const next = applyImproveEdit(s, { kind: 'remove', indexes: [1], why });
    expect(actionsOf(next)).toEqual([ACTIONS[0], ACTIONS[2], ACTIONS[3]]);
  });

  it('merge joins two fills', () => {
    const { s } = sentState();
    const next = reviewReducer(s, {
      type: 'aiEdit',
      edit: { kind: 'merge', indexes: [1, 2], why },
    });
    expect(actionsOf(next)).toEqual([ACTIONS[0], ACTIONS[2], ACTIONS[3]]);
  });

  it('replace-selector keeps the old one as a fallback', () => {
    const { s } = sentState();
    const next = applyImproveEdit(s, {
      kind: 'replace-selector',
      index: 3,
      selector: '[data-test="go"]',
      why,
    });
    expect(actionsOf(next)[3]).toEqual({
      type: 'click',
      selector: '[data-test="go"]',
      fallbackSelectors: ['role=button[name="Go"]'],
    });
  });

  it('add-action inserts a wait after its action', () => {
    const { s } = sentState();
    const next = applyImproveEdit(s, {
      kind: 'add-action',
      after: 3,
      action: { type: 'waitForResponse', urlContains: '/api/session' },
      why,
    });
    expect(actionsOf(next)).toHaveLength(5);
    expect(actionsOf(next)[4]).toEqual({ type: 'waitForResponse', urlContains: '/api/session' });
  });

  it('a second edit still resolves against the list that was sent', () => {
    const { s, sent } = sentState();
    const once = applyImproveEdit(s, { kind: 'remove', indexes: [0], why });
    expect(aiSuggestionsStale(once, sent)).toBe(false);
    const twice = applyImproveEdit(once, {
      kind: 'replace-selector',
      index: 3,
      selector: '#go',
      why,
    });
    expect(actionsOf(twice)).toHaveLength(3);
    expect(actionsOf(twice)[2]).toMatchObject({ selector: '#go' });
  });

  it('edits against a changed list are stale', () => {
    const { s, sent } = sentState();
    const draft = bakedDraft(s);
    const edited = reviewReducer(s, {
      type: 'draft',
      draft: {
        ...draft,
        actions: draft.actions.map((a, i) =>
          i === 3 ? { ...a, action: { type: 'click', selector: '#by-hand' } } : a,
        ),
      },
    });
    expect(aiSuggestionsStale(edited, sent)).toBe(true);
    expect(applyImproveEdit(edited, { kind: 'remove', indexes: [1], why })).toBe(edited);
  });
});
