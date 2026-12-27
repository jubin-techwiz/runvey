import { isDeepStrictEqual } from 'node:util';
import type {
  ApiDefinition,
  ApiList,
  ApiQuery,
  TagList,
  UpdateApiRequest,
} from '@runvey/contracts';
import type { Db } from '../db/client.ts';
import { notFound } from '../errors.ts';
import {
  DefinitionRepository,
  type DefinitionRow,
  type DefinitionValues,
} from '../repositories/definition-repository.ts';

export function toApiDefinition(row: DefinitionRow): ApiDefinition {
  return {
    id: row.id,
    sourceId: row.sourceId,
    tag: row.tag,
    tags: row.tags,
    method: row.method,
    path: row.path,
    operationId: row.operationId,
    summary: row.summary,
    description: row.description,
    parameters: row.parameters,
    requestBody: row.requestBody,
    responses: row.responses,
    edited: row.edited,
    updatedAt: row.updatedAt.toISOString(),
  };
}

// The endpoints of the current workspace: search, tags, and editing one. An edit marks the
// endpoint edited, so a re-import asks before replacing it; a save that changes nothing doesn't.
export class CatalogService {
  private readonly definitions: DefinitionRepository;

  constructor(db: Db) {
    this.definitions = new DefinitionRepository(db);
  }

  async list(query: ApiQuery): Promise<ApiList> {
    const { rows, total } = await this.definitions.search(query, query);
    return { apis: rows, total };
  }

  async tags(sourceId?: string): Promise<TagList> {
    return { tags: await this.definitions.tagCounts(sourceId) };
  }

  async get(id: string): Promise<ApiDefinition> {
    return toApiDefinition(await this.require(id));
  }

  async update(id: string, input: UpdateApiRequest): Promise<ApiDefinition> {
    const stored = await this.require(id);
    // Only the fields that change. The keys are the request schema's own.
    const patch = Object.fromEntries(
      (Object.entries(input) as Array<[keyof UpdateApiRequest, unknown]>).filter(
        ([key, value]) => value !== undefined && !isDeepStrictEqual(stored[key], value),
      ),
    ) as Partial<DefinitionValues>;
    if (Object.keys(patch).length === 0) return toApiDefinition(stored);
    // The primary tag is always one of the tags.
    if (patch.tag !== undefined || patch.tags !== undefined) {
      const tag = patch.tag ?? stored.tag;
      const tags = patch.tags ?? stored.tags;
      patch.tags = tags.includes(tag) ? tags : [tag, ...tags];
    }
    const row = await this.definitions.change(id, { ...patch, edited: true });
    if (!row) throw notFound('No such API.');
    return toApiDefinition(row);
  }

  private async require(id: string): Promise<DefinitionRow> {
    const row = await this.definitions.findById(id);
    if (!row) throw notFound('No such API.');
    return row;
  }
}
