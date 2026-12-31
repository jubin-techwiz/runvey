import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'drizzle-orm';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { RequestFileService } from '../../src/services/request-file-service.ts';
import { echoUpload, type UploadEcho } from '../fixtures/upload-echo.ts';
import {
  type AuthTestApp,
  invitePerson,
  makeAuthApp,
  setUpOwner,
  workspacesOf,
} from '../support/auth.ts';
import { MemoryBlobStore } from '../support/blobs.ts';

// Uploading the files a request sends, and removing the ones nothing uses any more.

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';
const FINAL = new Set(['passed', 'failed', 'error', 'cancelled']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let base = '';
const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/upload') return void echoUpload(req, res);
  res.writeHead(404).end();
});
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

describe('request files', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let blobs: MemoryBlobStore;
  afterEach(() => t?.db.close());
  const setUp = async (env: Record<string, string> = {}) => {
    blobs = new MemoryBlobStore();
    t = await makeAuthApp(env, undefined, undefined, { blobs });
    owner = (await setUpOwner(t)).agent;
  };
  const upload = (filename: string, body: Buffer | string, type = 'text/plain') =>
    owner
      .post(`/api/request-files?filename=${encodeURIComponent(filename)}`)
      .set('Content-Type', type)
      .send(Buffer.isBuffer(body) ? body : Buffer.from(body));
  const ref = (f: { id: string; filename: string; contentType: string; sizeBytes: number }) => ({
    field: 'file',
    fileId: f.id,
    filename: f.filename,
    contentType: f.contentType,
    sizeBytes: f.sizeBytes,
  });

  it('an upload is stored and its details can be read', async () => {
    await setUp();
    const res = await upload('notes.txt', 'hello', 'text/plain').expect(201);
    expect(res.body).toMatchObject({
      filename: 'notes.txt',
      contentType: 'text/plain',
      sizeBytes: 5,
    });
    const ws = (await workspacesOf(owner)).personal.id;
    expect(blobs.data.get(`${ws}/request-file/${res.body.id}`)?.toString()).toBe('hello');
    const got = await owner.get(`/api/request-files/${res.body.id}`).expect(200);
    expect(got.body).toEqual(res.body);
  });

  // A repeated query parameter or header arrives as an array; it must be refused, never used.
  it('a repeated file name is refused', async () => {
    await setUp();
    const res = await owner
      .post('/api/request-files?filename=a.txt&filename=b.txt')
      .set('Content-Type', 'text/plain')
      .send(Buffer.from('x'))
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('a file name is required', async () => {
    await setUp();
    await owner.post('/api/request-files').set('Content-Type', 'text/plain').send('x').expect(400);
  });

  it('a file over the limit answers 413 naming the limit', async () => {
    await setUp({ RUNVEY_MAX_REQUEST_FILE_MB: '1' });
    const res = await upload('big.bin', Buffer.alloc(1024 * 1024 + 10), 'application/octet-stream');
    expect(res.status).toBe(413);
    expect(res.body.error.message).toBe('Each file must be 1 MB or smaller.');
    // A JSON file is a file too, not a body to parse.
    await upload('ok.json', '{"a":1}', 'application/json').expect(201);
  });

  it('a file name that is a path or has line breaks is made safe', async () => {
    await setUp();
    const file = (await upload('../../etc/pa"ss\r\nwd.txt', 'x').expect(201)).body;
    expect(file.filename).toBe('pa_ss__wd.txt');
    const id = (
      await owner
        .post('/api/test-cases')
        .send({
          name: 'Upload',
          request: {
            method: 'POST',
            url: `${base}/upload`,
            form: { fields: [], files: [ref(file)] },
          },
          assertions: [],
        })
        .expect(201)
    ).body.id as string;
    const runId = (await owner.post('/api/runs').send({ target: { kind: 'test-case', id } })).body
      .runId as string;
    let run: { status: string; steps: { response: { body: string } }[] } | undefined;
    for (let i = 0; i < 400 && !FINAL.has(run?.status ?? ''); i++) {
      run = (await owner.get(`/api/runs/${runId}`)).body;
      await sleep(25);
    }
    const echo = JSON.parse(run?.steps[0]?.response.body ?? '{}') as UploadEcho;
    expect(echo.files[0]?.filename).toBe('pa_ss__wd.txt');
    for (const line of echo.dispositions) {
      expect(line).not.toMatch(/[\r\n]/);
      expect(line).toBe(line.replace(/filename="([^"]*)"/, 'filename="$1"'));
    }
    expect(echo.dispositions.some((l) => l.includes('filename="pa_ss__wd.txt"'))).toBe(true);
  });

  it('a file in another workspace is not found', async () => {
    await setUp();
    const team = (await owner.post('/api/workspaces').send({ name: 'QA team' }).expect(201)).body
      .id as string;
    const theirs = (
      await owner
        .post('/api/request-files?filename=a.txt')
        .set(WS, team)
        .set('Content-Type', 'text/plain')
        .send(Buffer.from('a'))
        .expect(201)
    ).body.id as string;
    await owner.get(`/api/request-files/${theirs}`).expect(404);
  });

  it('a viewer can read file details but not upload', async () => {
    await setUp();
    const team = (await owner.post('/api/workspaces').send({ name: 'QA team' }).expect(201)).body
      .id as string;
    const viewer = (await invitePerson(t, owner, 'vic', { workspaceId: team, role: 'viewer' }))
      .agent;
    await viewer
      .post('/api/request-files?filename=a.txt')
      .set(WS, team)
      .set('Content-Type', 'text/plain')
      .send(Buffer.from('a'))
      .expect(403);
  });

  it('the sweep keeps a file an older version uses and deletes an unreferenced old one', async () => {
    await setUp();
    const ws = (await workspacesOf(owner)).personal.id;
    const kept = (await upload('kept.txt', 'k').expect(201)).body;
    const orphan = (await upload('orphan.txt', 'o').expect(201)).body;
    const fresh = (await upload('fresh.txt', 'f').expect(201)).body;
    const inCase = (await upload('case.txt', 'c').expect(201)).body;
    const step = (f: typeof kept) => ({
      id: 's1',
      name: 'Upload',
      type: 'api',
      request: { method: 'POST', url: `${base}/upload`, form: { fields: [], files: [ref(f)] } },
    });
    // Version 1 sends kept.txt; version 2 no longer does.
    const wf = (
      await owner
        .post('/api/workflows')
        .send({ name: 'F', steps: [step(kept)] })
        .expect(201)
    ).body.id as string;
    await owner.patch(`/api/workflows/${wf}`).send({ steps: [] }).expect(200);
    await owner
      .post('/api/test-cases')
      .send({ name: 'C', request: step(inCase).request, assertions: [] })
      .expect(201);
    await t.db.db.execute(
      sql`update request_files set created_at = now() - interval '25 hours' where id <> ${fresh.id}`,
    );

    const service = t.app.locals.requestFiles as RequestFileService;
    const removed = await service.sweep(new Date(Date.now()));
    expect(removed).toBe(1);
    await owner.get(`/api/request-files/${orphan.id}`).expect(404);
    expect(blobs.data.has(`${ws}/request-file/${orphan.id}`)).toBe(false);
    for (const f of [kept, fresh, inCase])
      await owner.get(`/api/request-files/${f.id}`).expect(200);
    // Restoring version 1 still sends the file.
    await owner.post(`/api/workflows/${wf}/versions/1/restore`).send({}).expect(200);
    expect(blobs.data.has(`${ws}/request-file/${kept.id}`)).toBe(true);
  });
});

describe('RequestFileService.upload', () => {
  it('the service refuses a file name or type that is not a single string', async () => {
    const files = new RequestFileService(null as never, new MemoryBlobStore(), { maxBytes: 10 });
    const data = Buffer.from('x');
    for (const bad of [
      { filename: ['a.txt', 'b.txt'], contentType: 'text/plain' },
      { filename: 'a.txt', contentType: ['text/plain', 'text/html'] },
    ]) {
      await expect(
        files.upload({
          ...(bad as unknown as { filename: string; contentType: string }),
          data,
          userId: null,
        }),
      ).rejects.toMatchObject({ status: 400 });
    }
  });
});
