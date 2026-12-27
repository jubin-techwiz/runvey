import type { Logger } from 'pino';

// A security-relevant event: who did what, to what, and when. Never carries passwords or tokens.
export type AuditEvent = {
  type: string;
  actorId?: string;
  workspaceId?: string;
  targetId?: string;
  ip?: string;
  at: Date;
};

// Where audit events go. The open-source build writes them to the server log; a stored, searchable
// audit log with retention is a separate module that implements this interface (ADR-0004).
export interface AuditSink {
  record(event: AuditEvent): void;
}

export function logAuditSink(logger: Logger): AuditSink {
  return {
    record: (event) => logger.info({ audit: { ...event, at: event.at.toISOString() } }, event.type),
  };
}
