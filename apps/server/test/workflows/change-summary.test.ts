import type { WorkflowContent, WorkflowStep } from '@runvey/contracts';
import { describe, expect, it } from 'vitest';
import { summarizeChange } from '../../src/services/workflow-history.ts';

const step = (id: string, name: string, url = '/x'): WorkflowStep =>
  ({ id, name, type: 'api', request: { method: 'GET', url } }) as unknown as WorkflowStep;

const base: WorkflowContent = {
  name: 'Checkout',
  description: '',
  tags: [],
  environmentId: null,
  variables: [],
  steps: [step('s1', 'Sign in'), step('s2', 'Get pet'), step('s3', 'Buy')],
};

describe('summarizeChange', () => {
  it('a new workflow is Created', () => {
    expect(summarizeChange(null, base)).toBe('Created');
  });
  it('a rename', () => {
    expect(summarizeChange(base, { ...base, name: 'Guest checkout' })).toBe(
      'Renamed to "Guest checkout"',
    );
  });
  it('an added step', () => {
    expect(summarizeChange(base, { ...base, steps: [...base.steps, step('s4', 'Check')] })).toBe(
      'Added step "Check"',
    );
  });
  it('a removed step', () => {
    expect(summarizeChange(base, { ...base, steps: base.steps.slice(0, 2) })).toBe(
      'Removed step "Buy"',
    );
  });
  it('a changed step is numbered as it is now', () => {
    const steps = [base.steps[0], step('s2', 'Get pet', '/pet/{{petId}}'), base.steps[2]];
    expect(summarizeChange(base, { ...base, steps: steps as WorkflowStep[] })).toBe(
      'Changed step 2 "Get pet"',
    );
  });
  it('reordered steps', () => {
    const [a, b, c] = base.steps as [WorkflowStep, WorkflowStep, WorkflowStep];
    expect(summarizeChange(base, { ...base, steps: [a, c, b] })).toBe('Reordered steps');
  });
  it('variables', () => {
    expect(summarizeChange(base, { ...base, variables: [{ name: 'petId', value: '7' }] })).toBe(
      'Changed variables',
    );
  });
  it('the environment', () => {
    expect(summarizeChange(base, { ...base, environmentId: 'env-1' })).toBe(
      'Changed the environment',
    );
  });
  it('the description or tags', () => {
    expect(summarizeChange(base, { ...base, tags: ['smoke'] })).toBe(
      'Changed the description or tags',
    );
  });
  it('several changes are joined, and a long summary is cut at 200 characters', () => {
    expect(
      summarizeChange(base, { ...base, name: 'B', variables: [{ name: 'a', value: '' }] }),
    ).toBe('Renamed to "B"; Changed variables');
    const long = summarizeChange(base, { ...base, name: 'n'.repeat(300) });
    expect(long).toHaveLength(200);
    expect(long.endsWith('…')).toBe(true);
  });
  it('key order inside a step is not a change', () => {
    const s = { request: { url: '/x', method: 'GET' }, type: 'api', name: 'Sign in', id: 's1' };
    expect(
      summarizeChange(base, {
        ...base,
        steps: [s as unknown as WorkflowStep, ...base.steps.slice(1)],
      }),
    ).toBe('');
  });
});
