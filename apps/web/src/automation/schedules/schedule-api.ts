import {
  type CreateScheduleRequest,
  Schedule,
  SchedulePreview,
  type UpdateScheduleRequest,
} from '@runvey/contracts';
import type { z } from 'zod';
import { api } from '@/api/client.ts';

export const createSchedule = (
  workspaceId: string | null,
  body: z.input<typeof CreateScheduleRequest>,
) => api('POST', '/schedules', { schema: Schedule, body, workspaceId });

export const updateSchedule = (
  workspaceId: string | null,
  id: string,
  body: UpdateScheduleRequest,
) => api('PATCH', `/schedules/${encodeURIComponent(id)}`, { schema: Schedule, body, workspaceId });

export const previewSchedule = (
  workspaceId: string | null,
  cron: string,
  timezone: string,
  signal?: AbortSignal,
) =>
  api('GET', '/schedules/preview', {
    schema: SchedulePreview,
    query: { cron, timezone },
    workspaceId,
    ...(signal ? { signal } : {}),
  });
