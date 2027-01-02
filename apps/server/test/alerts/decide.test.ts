import { describe, expect, it } from 'vitest';
import { type AlertInput, decideAlert } from '../../src/alerts/decide.ts';

const notify = (over: Partial<AlertInput['notify']> = {}): AlertInput['notify'] => ({
  channelIds: ['ch_1'],
  on: 'state-change',
  afterFailures: 1,
  ...over,
});
const input = (over: Partial<AlertInput> = {}): AlertInput => ({
  trigger: 'cron',
  outcome: 'failed',
  failuresBefore: 0,
  state: 'ok',
  notify: notify(),
  ...over,
});

describe('decideAlert', () => {
  it('the first failure sends "failed" and the schedule is failing', () => {
    expect(decideAlert(input())).toEqual({ send: 'failed', state: 'failing' });
  });

  it('an error run counts as a failure', () => {
    expect(decideAlert(input({ outcome: 'error' }))).toEqual({ send: 'failed', state: 'failing' });
  });

  it('still failing: nothing under state-change, again under every-failure', () => {
    const still = { failuresBefore: 1, state: 'failing' as const };
    expect(decideAlert(input(still))).toEqual({ send: null, state: 'failing' });
    expect(decideAlert(input({ ...still, notify: notify({ on: 'every-failure' }) }))).toEqual({
      send: 'failed',
      state: 'failing',
    });
  });

  it('a pass after failing sends one "recovered"; a pass while ok sends nothing', () => {
    expect(decideAlert(input({ outcome: 'passed', failuresBefore: 3, state: 'failing' }))).toEqual({
      send: 'recovered',
      state: 'ok',
    });
    expect(decideAlert(input({ outcome: 'passed' }))).toEqual({ send: null, state: 'ok' });
  });

  it('with afterFailures 3, the third failure in a row alerts', () => {
    const n = notify({ afterFailures: 3 });
    expect(decideAlert(input({ notify: n, failuresBefore: 0 }))).toEqual({
      send: null,
      state: 'ok',
    });
    expect(decideAlert(input({ notify: n, failuresBefore: 1 }))).toEqual({
      send: null,
      state: 'ok',
    });
    expect(decideAlert(input({ notify: n, failuresBefore: 2 }))).toEqual({
      send: 'failed',
      state: 'failing',
    });
  });

  it('a pass before the threshold sends no recovery', () => {
    const n = notify({ afterFailures: 3 });
    expect(decideAlert(input({ notify: n, outcome: 'passed', failuresBefore: 2 }))).toEqual({
      send: null,
      state: 'ok',
    });
  });

  it('Run now never sends and never moves the state', () => {
    expect(decideAlert(input({ trigger: 'manual' }))).toEqual({ send: null, state: 'ok' });
    expect(decideAlert(input({ trigger: 'manual', outcome: 'passed', state: 'failing' }))).toEqual({
      send: null,
      state: 'failing',
    });
  });

  it('a cancelled run changes nothing', () => {
    expect(decideAlert(input({ outcome: 'cancelled', state: 'failing' }))).toEqual({
      send: null,
      state: 'failing',
    });
  });

  it('with no channels, the state is still tracked', () => {
    const none = notify({ channelIds: [] });
    expect(decideAlert(input({ notify: none }))).toEqual({ send: null, state: 'failing' });
    expect(
      decideAlert(input({ notify: none, outcome: 'passed', state: 'failing', failuresBefore: 1 })),
    ).toEqual({ send: null, state: 'ok' });
  });
});
