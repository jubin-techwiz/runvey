import type { TestKind, TestSummary } from '@runvey/contracts';
import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { testQuery, testsQuery } from '@/api/queries.ts';

// The most a picker lists at once (the list API's largest page). Search reaches the rest.
export const PICKER_SIZE = 100;

// Tests to choose from: the first PICKER_SIZE, or the first PICKER_SIZE matching what was typed.
export function usePickerTests(workspaceId: string | null, kind?: TestKind) {
  const [find, setFind] = useState('');
  const q = useDeferredValue(find.trim());
  const list = useQuery({
    ...testsQuery(workspaceId, {
      ...(kind ? { kind } : {}),
      ...(q ? { q } : {}),
      pageSize: PICKER_SIZE,
    }),
    placeholderData: keepPreviousData,
  });
  return { find, setFind, tests: list.data?.tests ?? ([] as TestSummary[]) };
}

export type TestRef = { kind: Exclude<TestKind, 'suite'>; id: string };

// Names of referenced tests that no list on the page holds, fetched one by one: a string once
// found, undefined while loading, null when it can't be read (deleted).
export function useTestNames(
  workspaceId: string | null,
  refs: TestRef[],
  enabled: boolean,
): Map<string, string | null | undefined> {
  const results = useQueries({
    queries: refs.map((r) => ({
      ...testQuery(workspaceId, r.kind, r.id),
      enabled,
      retry: false,
    })),
  });
  return new Map(
    refs.map((r, i) => {
      const res = results[i];
      return [r.id, res?.data ? res.data.name : res?.isError ? null : undefined];
    }),
  );
}
