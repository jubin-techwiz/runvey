import type { BrowserAction, ImproveRecordingProposal } from '@runvey/contracts';
import { untrusted } from '../delimit.ts';
import type { ContextDeps } from './deps.ts';
import { type BuiltContext, keep } from './format.ts';

export async function improveRecordingContext(
  deps: ContextDeps,
  subject: { recordingId: string; actions: BrowserAction[] },
): Promise<BuiltContext<ImproveRecordingProposal>> {
  deps.recorder.get(subject.recordingId); // 404 when it isn't this workspace's
  const secrets = [...deps.recorder.recordedSecrets(subject.recordingId).values()];
  const list = subject.actions.map((a, i) => `${i}: ${JSON.stringify(a)}`).join('\n');
  const n = subject.actions.length;
  const inRange = (i: number) => i >= 0 && i < n;
  return {
    subjectKind: 'recording',
    subjectId: subject.recordingId,
    context: `The recording's actions, as the reviewer holds them now (${n}):\n${untrusted('actions', list)}`,
    extraSecrets: secrets,
    check: (p) => {
      const { kept, dropped } = keep(p.edits, (e) =>
        e.kind === 'remove' || e.kind === 'merge'
          ? e.indexes.every(inRange)
          : e.kind === 'replace-selector'
            ? inRange(e.index)
            : inRange(e.after),
      );
      return { proposal: { edits: kept }, dropped };
    },
  };
}
