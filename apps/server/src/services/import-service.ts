import { createHash } from 'node:crypto';
import type {
  ApiSource,
  DiscoverResponse,
  ImportResult,
  SourceList,
  SourceOrigin,
} from '@runvey/contracts';
import type { AuditSink } from '../auth/audit.ts';
import { requireWorkspace } from '../context/request-context.ts';
import type { Db } from '../db/client.ts';
import { conflict, notFound } from '../errors.ts';
import { detectImportFormat, parseDefinitionText } from '../imports/detect-format.ts';
import { InvalidDefinitionError, NOT_A_DEFINITION } from '../imports/errors.ts';
import { parseOpenApi } from '../imports/openapi-import.ts';
import { parsePostman } from '../imports/postman-import.ts';
import {
  discoverSpecGroups,
  type FetchedText,
  guardedGetText,
  MAX_SPEC_BYTES,
} from '../imports/spec-discovery.ts';
import type { ParsedImport } from '../imports/types.ts';
import { DefinitionRepository } from '../repositories/definition-repository.ts';
import { SecretCodec } from '../repositories/secret-codec.ts';
import { SourceRepository, type SourceRow } from '../repositories/source-repository.ts';
import { isUniqueViolation } from '../repositories/user-repository.ts';
import type { Keyring } from '../security/encryption.ts';
import { ResponseTooLargeError } from '../security/guarded-http.ts';
import type { NetGuard } from '../security/net-guard.ts';
import { maskHeaderMap, maskVariables } from '../security/secret-fields.ts';

const MAX_SOURCES = 200;

const alreadyImported = (name: string) =>
  conflict(`This URL is already imported as "${name}". Re-import that source to update it.`);

// What the browser sees: values from the definition, with secrets masked.
export function toApiSource(row: SourceRow): ApiSource {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    origin: row.origin,
    location: row.location,
    specVersion: row.specVersion,
    apiCount: row.apiCount,
    detectedBaseUrl: row.detectedBaseUrl,
    detectedAuth: row.detectedAuth,
    variables: maskVariables(row.sourceVariables),
    defaultHeaders: maskHeaderMap(row.sourceDefaultHeaders),
    importedAt: row.importedAt.toISOString(),
  };
}

// The text as a definition: parsed, recognised and read. Throws InvalidDefinitionError (422).
export async function parseImport(raw: string, specUrl?: string): Promise<ParsedImport> {
  const doc = await parseDefinitionText(raw);
  switch (detectImportFormat(doc)) {
    case 'openapi':
      return parseOpenApi(doc, specUrl ? { specUrl } : {});
    case 'postman':
      return parsePostman(doc);
    default:
      throw new InvalidDefinitionError(NOT_A_DEFINITION);
  }
}

// Importing definitions into the current workspace: from a URL (through the net guard), an
// uploaded file or pasted text. A source and all its endpoints are saved in one transaction.
export class ImportService {
  private readonly db: Db;
  private readonly sources: SourceRepository;
  private readonly definitions: DefinitionRepository;
  private readonly guard: NetGuard;
  private readonly audit: AuditSink;

  constructor(deps: { db: Db; keyring: Keyring; guard: NetGuard; audit: AuditSink }) {
    this.db = deps.db;
    this.sources = new SourceRepository(deps.db, new SecretCodec(deps.keyring));
    this.definitions = new DefinitionRepository(deps.db);
    this.guard = deps.guard;
    this.audit = deps.audit;
  }

  // What a URL holds, without saving anything: one definition, or a docs page that lists several.
  async discover(url: string): Promise<DiscoverResponse> {
    const fetched = await guardedGetText(this.guard, url);
    try {
      const parsed = await parseImport(fetched.raw, fetched.finalUrl);
      return {
        kind: 'definition',
        type: parsed.type,
        title: parsed.name,
        specVersion: parsed.specVersion,
        apiCount: parsed.definitions.length,
      };
    } catch (err) {
      const found = await this.groupsIn(url, fetched, err);
      return { kind: 'groups', groups: found.groups, primaryName: found.primaryName };
    }
  }

  async importFromUrl(url: string): Promise<ImportResult> {
    const existing = await this.sources.findByUrl(url);
    if (existing) throw alreadyImported(existing.name);
    const fetched = await guardedGetText(this.guard, url);
    let parsed: ParsedImport;
    try {
      parsed = await parseImport(fetched.raw, fetched.finalUrl);
    } catch (err) {
      const found = await this.groupsIn(url, fetched, err);
      throw new InvalidDefinitionError(
        `This page lists ${found.groups.length} definitions. Choose one to import.`,
      );
    }
    return this.save(parsed, fetched.raw, 'url', url);
  }

  async importContent(
    content: string,
    origin: 'file' | 'paste',
    fileName?: string,
  ): Promise<ImportResult> {
    if (Buffer.byteLength(content) > MAX_SPEC_BYTES)
      throw new ResponseTooLargeError(MAX_SPEC_BYTES);
    return this.save(
      await parseImport(content),
      content,
      origin,
      origin === 'file' ? (fileName ?? null) : null,
    );
  }

  async list(): Promise<SourceList> {
    return { sources: (await this.sources.listDecrypted()).map(toApiSource) };
  }

  async delete(id: string): Promise<void> {
    // Its endpoints go with it (ON DELETE CASCADE).
    if (!(await this.sources.delete(id))) throw notFound('No such source.');
    this.record('source.deleted', id);
  }

  // The definitions a fetched page points at; otherwise the reason it wasn't a definition.
  private async groupsIn(url: string, fetched: FetchedText, reason: unknown) {
    if (!(reason instanceof InvalidDefinitionError)) throw reason;
    const found = await discoverSpecGroups(this.guard, url, fetched).catch(() => null);
    if (!found || found.groups.length === 0) throw reason;
    return found;
  }

  private async save(
    parsed: ParsedImport,
    raw: string,
    origin: SourceOrigin,
    location: string | null,
  ): Promise<ImportResult> {
    if ((await this.sources.findAll()).length >= MAX_SOURCES) {
      throw new InvalidDefinitionError(`A workspace can have at most ${MAX_SOURCES} sources.`);
    }
    let source: SourceRow;
    try {
      source = await this.db.transaction(async (tx) => {
        const created = await this.sources.on(tx).create({
          name: parsed.name,
          type: parsed.type,
          origin,
          location,
          specVersion: parsed.specVersion,
          apiCount: parsed.definitions.length,
          rawHash: createHash('sha256').update(raw).digest('hex'),
          serviceBaseUrl: null,
          detectedBaseUrl: parsed.detectedBaseUrl,
          detectedAuth: parsed.detectedAuth,
          sourceVariables: parsed.sourceVariables,
          sourceDefaultHeaders: parsed.sourceDefaultHeaders,
          importedAt: new Date(),
        });
        await this.definitions.on(tx).insertMany(created.id, parsed.definitions);
        return created;
      });
    } catch (err) {
      if (isUniqueViolation(err) && location) {
        throw alreadyImported((await this.sources.findByUrl(location))?.name ?? location);
      }
      throw err;
    }
    this.record('source.imported', source.id);
    return { sourceId: source.id, apiCount: parsed.definitions.length, warnings: parsed.warnings };
  }

  private record(type: string, targetId: string) {
    const ctx = requireWorkspace();
    this.audit.record({
      type,
      targetId,
      workspaceId: ctx.workspaceId,
      at: new Date(),
      ...(ctx.userId ? { actorId: ctx.userId } : {}),
    });
  }
}
