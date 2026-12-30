import { type RecordedEvent, type Recording, RecordingEvent } from '@runvey/contracts';
import { useEffect, useState } from 'react';

export type ClosedReason = Extract<RecordingEvent, { type: 'closed' }>['reason'];

export type RecordingStream = {
  // In the order they were captured, removed ones included (they keep their numbers).
  events: RecordedEvent[];
  stopped: Recording | null;
  closed: ClosedReason | null;
};

const EMPTY: RecordingStream = { events: [], stopped: null, closed: null };

function upsert(events: RecordedEvent[], event: RecordedEvent): RecordedEvent[] {
  const at = events.findIndex((e) => e.seq === event.seq);
  if (at === -1) return [...events, event].sort((a, b) => a.seq - b.seq);
  return events.map((e, i) => (i === at ? event : e));
}

export function applyRecordingEvent(s: RecordingStream, e: RecordingEvent): RecordingStream {
  switch (e.type) {
    case 'event-added':
    case 'event-updated':
      return { ...s, events: upsert(s.events, e.event) };
    case 'screenshot':
      return {
        ...s,
        events: s.events.map((x) => (x.seq === e.seq ? { ...x, screenshot: true } : x)),
      };
    case 'stopped':
      return { ...s, stopped: e.recording, events: e.recording.events };
    case 'closed':
      return { ...s, closed: e.reason };
  }
}

// A recording's events over Server-Sent Events: what was captured so far, then each new action.
// The workspace is in the path because EventSource can't send headers. Passwords arrive as dots.
export function useRecordingStream(
  recordingId: string | null,
  workspaceId: string | null,
): RecordingStream {
  const [state, setState] = useState<RecordingStream>(EMPTY);
  useEffect(() => {
    setState(EMPTY);
    if (!recordingId || !workspaceId) return;
    const source = new EventSource(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/recordings/${encodeURIComponent(recordingId)}/stream`,
    );
    source.onmessage = (message) => {
      let parsed: ReturnType<typeof RecordingEvent.safeParse>;
      try {
        parsed = RecordingEvent.safeParse(JSON.parse(message.data as string));
      } catch {
        return;
      }
      if (!parsed.success) return;
      const event = parsed.data;
      setState((s) => applyRecordingEvent(s, event));
      // Nothing more comes; closing stops the browser from reconnecting.
      if (event.type === 'stopped' || event.type === 'closed') source.close();
    };
    return () => source.close();
  }, [recordingId, workspaceId]);
  return state;
}
