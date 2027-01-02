import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { setCurrentWorkspace } from '@/api/client.ts';
import { createQueryClient } from '@/query-client.ts';
import { FakeEventSource } from '@/test/fake-event-source.ts';
import { useRunStream } from './use-run-stream.ts';

const summary = (status: string) => ({
  id: 'r1',
  kind: 'workflow',
  refId: 'w1',
  refName: 'Checkout',
  runNumber: 48,
  status,
  trigger: { type: 'manual', refId: null, name: null },
  alerts: null,
  environment: null,
  environmentSource: 'none',
  startedAt: '2026-12-27T10:00:00.000Z',
  finishedAt: status === 'running' ? null : '2026-12-27T10:00:07.000Z',
  durationMs: status === 'running' ? null : 7000,
  counts: { total: 2, passed: 2, failed: 0, skipped: 0 },
  failure: null,
  parentRunId: null,
  startedBy: null,
  createdAt: '2026-12-27T10:00:00.000Z',
});

const passedStep = (index: number, name: string) => ({
  index,
  stepId: `s${index}`,
  name,
  type: 'api',
  status: 'passed',
  disabled: false,
  durationMs: 12,
  request: null,
  response: null,
  assertions: [],
  extracted: {},
  warnings: [],
  error: null,
  curl: null,
  poll: null,
  children: [],
});

describe('useRunStream', () => {
  it('stream reconnect does not duplicate steps', async () => {
    setCurrentWorkspace('w1');
    const queryClient = createQueryClient();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const { result } = renderHook(() => useRunStream('r1'), { wrapper });
    const es = FakeEventSource.latest();
    expect(es.url).toBe('/api/workspaces/w1/runs/r1/events');
    act(() => {
      es.emit({ type: 'run-start', run: summary('running') }, 1);
      es.emit({ type: 'step-start', path: [0], name: 'Sign in', total: 2 }, 2);
      es.emit({ type: 'step-complete', path: [0], step: passedStep(0, 'Sign in') }, 3);
    });
    expect(result.current.steps.get('0')).toMatchObject({ status: 'passed' });
    expect(result.current.done).toBe(false);
    act(() => {
      es.drop();
      // the server replays from Last-Event-ID; anything already seen is ignored
      es.emit({ type: 'step-complete', path: [0], step: passedStep(0, 'Sign in') }, 3);
      es.emit({ type: 'step-start', path: [1], name: 'Create order', total: 2 }, 4);
    });
    expect(result.current.steps.get('1')).toBe('running');
    act(() => {
      es.emit(
        {
          type: 'step-progress',
          path: [1],
          attempt: 3,
          elapsedMs: 9000,
          lastStatus: 202,
          nextInMs: 5000,
        },
        5,
      );
    });
    expect(result.current.progress.get('1')).toMatchObject({ attempt: 3, nextInMs: 5000 });
    act(() => {
      es.emit({ type: 'step-complete', path: [1], step: passedStep(1, 'Create order') }, 6);
      es.emit({ type: 'run-complete', run: summary('passed') }, 7);
    });
    expect(result.current.completed).toBe(2);
    expect(result.current.done).toBe(true);
    expect(result.current.run?.status).toBe('passed');
    expect(es.closed).toBe(true);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['run', 'w1', 'r1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['runs', 'w1'] });
  });

  it('a finished run sends one run-complete without an id', () => {
    setCurrentWorkspace('w1');
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: createQueryClient() }, children);
    const { result } = renderHook(() => useRunStream('r1'), { wrapper });
    act(() => FakeEventSource.latest().emit({ type: 'run-complete', run: summary('failed') }));
    expect(result.current.done).toBe(true);
    expect(result.current.run?.status).toBe('failed');
  });

  it('opens nothing without a run', () => {
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: createQueryClient() }, children);
    renderHook(() => useRunStream(null), { wrapper });
    expect(FakeEventSource.instances).toHaveLength(0);
  });
});
