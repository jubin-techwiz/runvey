import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type {
  ImportResult,
  ReimportApplyRequest,
  ReimportPreview,
  ReimportPreviewRequest,
} from '@runvey/contracts';
import type { AuditSink } from '../auth/audit.ts';
import { requireWorkspace } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';
import { badRequest, conflict, gone, notFound } from '../errors.ts';
import { InvalidDefinitionError } from '../imports/errors.ts';
import { guardedGetText, MAX_SPEC_BYTES } from '../imports/spec-discovery.ts';
import type { NewDefinition, ParsedImport } from '../imports/types.ts';
import { DefinitionRepository, type DefinitionRow } from '../repositories/definition-repository.ts';
import { SecretCodec } from '../repositories/secret-codec.ts';
import { SourceRepository, type SourceRow } from '../repositories/source-repository.ts';
import { isUniqueViolation } from '../repositories/user-repository.ts';
import type { Keyring } from '../security/encryption.ts';
import { ResponseTooLargeError } from '../security/guarded-http.ts';
import type { NetGuard } from '../security/net-guard.ts';
import { keyed, summarizeChanges } from './api-change.ts';
import { parseImport } from './import-service.ts';
import { endpointUsage } from './test-library-service.ts';

export const PREVIEW_TTL_MS = 15 * 60_000;
// Previews hold a parsed definition in memory; keep only the most recent ones.
const MAX_PREVIEWS = 20;
const EXPIRED = 'This preview has expired. Run the comparison again.';

const KIND = { openapi: 'an OpenAPI definition', postman: 'a Postman collection' } as const;

type Preview = {
  workspaceId: string;
  sourceId: string;
  parsed: ParsedImport;
  rawHash: string;
  location: string | null;
  expiresAt: number;
};

// Comparisons waiting to be applied. In memory: a preview lives 15 minutes and is used once, so a
// restart only means running the comparison again.
export class PreviewStore {
  private readonly previews = new Map<string, Preview>();

  put(preview: Preview): string {
    const now = Date.now();
    for (const [id, p] of this.previews) if (p.expiresAt <= now) this.previews.delete(id);
    while (this.previews.size >= MAX_PREVIEWS) {
      const oldest = this.previews.keys().next().value;
      if (oldest === undefined) break;
      this.previews.delete(oldest);
    }
    const id = randomUUID();
    this.previews.set(id, preview);
    return id;
  }

  // The preview, once, if it is this workspace's, for this source, and not expired.
  take(id: string, workspaceId: string, sourceId: string): Preview | undefined {
    const p = this.previews.get(id);
    if (!p || p.workspaceId !== workspaceId || p.sourceId !== sourceId) return undefined;
    this.previews.delete(id);
    return p.expiresAt > Date.now() ? p : undefined;
  }
}

const valuesOf = (d: NewDefinition) => ({
  tag: d.tag,
  tags: d.tags,
  method: d.method,
  path: d.path,
  operationId: d.operationId,
  summary: d.summary,
  description: d.description,
  parameters: d.parameters,
  requestBody: d.requestBody,
  responses: d.responses,
  specFingerprint: d.specFingerprint,
});

const sameAs = (row: DefinitionRow, values: ReturnType<typeof valuesOf>) =>
  (Object.keys(values) as Array<keyof typeof values>).every((k) =>
    isDeepStrictEqual(row[k], values[k]),
  );

// Re-importing a source in two steps: compare the new version with what is stored, then apply that
// comparison. Endpoints keep their ids, so what refers to them (tests, from M2) stays attached.
export class ReimportService {
  private readonly db: Db;
  private readonly sources: SourceRepository;
  private readonly definitions: DefinitionRepository;
  private readonly guard: NetGuard;
  private readonly audit: AuditSink;
  private readonly previews: PreviewStore;

  constructor(deps: {
    db: Db;
    keyring: Keyring;
    guard: NetGuard;
    audit: AuditSink;
    previews: PreviewStore;
  }) {
    this.db = deps.db;
    this.sources = new SourceRepository(deps.db, new SecretCodec(deps.keyring));
    this.definitions = new DefinitionRepository(deps.db);
    this.guard = deps.guard;
    this.audit = deps.audit;
    this.previews = deps.previews;
  }

  async preview(sourceId: string, input: ReimportPreviewRequest): Promise<ReimportPreview> {
    const source = await this.require(sourceId);
    const { raw, specUrl, location } = await this.newVersion(source, input);
    const parsed = await parseImport(raw, specUrl);
    if (parsed.type !== source.type) {
      const kind = KIND[parsed.type];
      throw new InvalidDefinitionError(`This is ${kind}, but this source is ${KIND[source.type]}.`);
    }
    const stored = await this.definitions.listBySource(sourceId);
    const usage = await endpointUsage(
      this.db,
      stored.map((d) => d.id),
    );
    const changes = summarizeChanges(stored, parsed.definitions, usage);
    const expiresAt = Date.now() + PREVIEW_TTL_MS;
    const previewId = this.previews.put({
      workspaceId: requireWorkspace().workspaceId,
      sourceId,
      parsed,
      rawHash: createHash('sha256').update(raw).digest('hex'),
      location,
      expiresAt,
    });
    return {
      previewId,
      expiresAt: new Date(expiresAt).toISOString(),
      changes,
      warnings: parsed.warnings,
    };
  }

  async apply(sourceId: string, input: ReimportApplyRequest): Promise<ImportResult> {
    const ctx = requireWorkspace();
    await this.require(sourceId);
    const preview = this.previews.take(input.previewId, ctx.workspaceId, sourceId);
    if (!preview) throw gone(EXPIRED);
    const { parsed } = preview;
    let apiCount: number;
    try {
      apiCount = await this.db.transaction(async (tx) => {
        const definitions = this.definitions.on(tx);
        // Matched against what is stored now, not at preview time, so edits made since are honoured.
        const stored = keyed(await definitions.listBySource(sourceId));
        const fresh = keyed(parsed.definitions);
        const inserts: ReturnType<typeof valuesOf>[] = [];
        for (const [key, d] of fresh) {
          const row = stored.get(key);
          const values = valuesOf(d);
          if (!row) inserts.push(values);
          else if (row.edited && input.keepEdited) continue;
          else if (row.edited || !sameAs(row, values))
            await definitions.change(row.id, { ...values, edited: false });
        }
        const gone = [...stored]
          .filter(([key, row]) => !fresh.has(key) && !(row.edited && input.keepEdited))
          .map(([, row]) => row.id);
        await definitions.deleteMany(gone);
        await definitions.insertMany(sourceId, inserts);
        const count = await definitions.countBySource(sourceId);
        await this.sources.on(tx).change(sourceId, {
          specVersion: parsed.specVersion,
          apiCount: count,
          rawHash: preview.rawHash,
          location: preview.location,
          detectedBaseUrl: parsed.detectedBaseUrl,
          detectedAuth: parsed.detectedAuth,
          sourceVariables: parsed.sourceVariables,
          sourceDefaultHeaders: parsed.sourceDefaultHeaders,
          importedAt: new Date(),
        });
        return count;
      });
    } catch (err) {
      if (isUniqueViolation(err))
        throw conflict('Another source is already imported from this URL.');
      throw err;
    }
    this.audit.record({
      type: 'source.reimported',
      targetId: sourceId,
      workspaceId: ctx.workspaceId,
      at: new Date(),
      ...(ctx.userId ? { actorId: ctx.userId } : {}),
    });
    return { sourceId, apiCount, warnings: parsed.warnings };
  }

  // The new text: sent content, or the source's URL (or the one it moved to) fetched again.
  private async newVersion(source: SourceRow, input: ReimportPreviewRequest) {
    if (input.content !== undefined) {
      if (Buffer.byteLength(input.content) > MAX_SPEC_BYTES)
        throw new ResponseTooLargeError(MAX_SPEC_BYTES);
      return { raw: input.content, specUrl: undefined, location: source.location };
    }
    if (source.origin !== 'url')
      throw badRequest('Paste or upload the new version of this definition.');
    const url = input.url ?? source.location;
    if (!url) throw badRequest('Send the URL of the new version.');
    const fetched = await guardedGetText(this.guard, url);
    return { raw: fetched.raw, specUrl: fetched.finalUrl, location: url };
  }

  private async require(id: string): Promise<SourceRow> {
    const row = await this.sources.findDecrypted(id);
    if (!row) throw notFound('No such source.');
    return row;
  }
}
