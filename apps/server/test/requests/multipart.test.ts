import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { RequestSpec } from '@runvey/contracts';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { echoUpload, type UploadEcho } from '../fixtures/upload-echo.ts';
import { type AuthTestApp, makeAuthApp, setUpOwner } from '../support/auth.ts';
import { MemoryBlobStore } from '../support/blobs.ts';

// API requests with form fields and files go out as multipart/form-data.

type Agent = ReturnType<typeof request.agent>;
const WS = 'x-runvey-workspace';
const FINAL = new Set(['passed', 'failed', 'error', 'cancelled']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const CSV = 'a,b\n1,2\n3,4';
const KEY = `k-${randomBytes(12).toString('hex')}`;

let base = '';
let other = '';
const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/upload') return void echoUpload(req, res);
  res.writeHead(404).end();
});
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  other = base.replace('127.0.0.1', 'localhost');
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

describe('multipart requests', () => {
  let t: AuthTestApp;
  let owner: Agent;
  afterEach(() => t?.db.close());
  const setUp = async () => {
    t = await makeAuthApp({}, undefined, undefined, { blobs: new MemoryBlobStore() });
    owner = (await setUpOwner(t)).agent;
  };
  const upload = async (filename: string, body: string, type = 'text/csv', ws?: string) => {
    const req = owner.post(`/api/request-files?filename=${encodeURIComponent(filename)}`);
    if (ws) req.set(WS, ws);
    return (await req.set('Content-Type', type).send(Buffer.from(body)).expect(201)).body as {
      id: string;
      filename: string;
      contentType: string;
      sizeBytes: number;
    };
  };
  const fileRef = (f: {
    id: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
  }) => ({
    field: 'file',
    fileId: f.id,
    filename: f.filename,
    contentType: f.contentType,
    sizeBytes: f.sizeBytes,
  });
  const runCase = async (requestSpec: unknown, extra: Record<string, unknown> = {}) => {
    const id = (
      await owner
        .post('/api/test-cases')
        .send({ name: 'Upload', request: requestSpec, assertions: [] })
        .expect(201)
    ).body.id as string;
    const runId = (
      await owner
        .post('/api/runs')
        .send({ target: { kind: 'test-case', id }, ...extra })
        .expect(202)
    ).body.runId as string;
    for (let i = 0; i < 1200; i++) {
      const res = await owner.get(`/api/runs/${runId}`).expect(200);
      if (FINAL.has(res.body.status)) return res.body;
      await sleep(25);
    }
    throw new Error('the run did not finish');
  };
  const echoOf = (run: { steps: { response: { body: string } }[] }) =>
    JSON.parse(run.steps[0]?.response.body ?? '{}') as UploadEcho;

  it('a request with form fields and a file sends multipart, and the echo sees them', async () => {
    await setUp();
    const file = await upload('data.csv', CSV);
    const run = await runCase(
      {
        method: 'POST',
        url: `${base}/upload`,
        form: { fields: [{ name: 'note', value: '{{n}}' }], files: [fileRef(file)] },
      },
      { variables: { n: 'hi' } },
    );
    expect(run.status).toBe('passed');
    const echo = echoOf(run);
    expect(echo.fields).toEqual({ note: 'hi' });
    expect(echo.files).toEqual([
      { field: 'file', filename: 'data.csv', contentType: 'text/csv', size: 11 },
    ]);
  });

  it('the stored request shows fields and file names, never file bytes', async () => {
    await setUp();
    const file = await upload('data.csv', CSV);
    const run = await runCase({
      method: 'POST',
      url: `${base}/upload`,
      form: { fields: [{ name: 'note', value: 'hi' }], files: [fileRef(file)] },
    });
    const step = run.steps[0];
    expect(step.request.body).toBe('note=hi\nfile: data.csv (text/csv, 11 bytes)');
    expect(step.request.headers['Content-Type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(JSON.stringify(step.request)).not.toContain('1,2');
  });

  it('copy as cURL uses -F', async () => {
    await setUp();
    const file = await upload('data.csv', CSV);
    const run = await runCase({
      method: 'POST',
      url: `${base}/upload`,
      headers: { 'Content-Type': 'multipart/form-data' },
      form: { fields: [{ name: 'note', value: 'hi' }], files: [fileRef(file)] },
    });
    const curl = run.steps[0].curl as string;
    expect(curl).toContain("--form-string 'note=hi'");
    expect(curl).toContain('-F \'file=@"data.csv"\'');
    expect(curl).not.toContain('boundary');
    expect(curl).not.toContain('--data-raw');
  });

  it("a secret in a form field goes only to the environment's hosts", async () => {
    await setUp();
    const environmentId = (
      await owner
        .post('/api/environments')
        .send({
          name: 'Local',
          baseUrl: base,
          variables: [{ name: 'key', value: KEY, secret: true }],
        })
        .expect(201)
    ).body.id as string;
    const spec = (url: string) => ({
      method: 'POST',
      url,
      form: { fields: [{ name: 'key', value: '{{key}}' }], files: [] },
    });
    const here = await runCase(spec(`${base}/upload`), { environmentId });
    // The echoed key is the secret, so the stored response masks it.
    expect(echoOf(here).fields.key).toBe('[REDACTED]');
    expect(here.steps[0].warnings).toEqual([]);
    expect(JSON.stringify(here.steps[0].request)).not.toContain(KEY);
    const elsewhere = await runCase(spec(`${other}/upload`), { environmentId });
    expect(echoOf(elsewhere).fields.key).toBe('');
    expect(elsewhere.steps[0].warnings.join(' ')).toContain('{{key}}');
  });

  it("a file in another workspace isn't sent, and the step says so", async () => {
    await setUp();
    const team = (await owner.post('/api/workspaces').send({ name: 'QA team' }).expect(201)).body
      .id as string;
    const theirs = await upload('data.csv', CSV, 'text/csv', team);
    const run = await runCase({
      method: 'POST',
      url: `${base}/upload`,
      form: { fields: [], files: [fileRef(theirs)] },
    });
    expect(run.steps[0].status).toBe('error');
    expect(run.steps[0].error).toBe('File data.csv is no longer available.');
  });
});

it('body and form together are refused', () => {
  const parsed = RequestSpec.safeParse({
    method: 'POST',
    url: '/upload',
    body: 'x',
    form: { fields: [], files: [] },
  });
  expect(parsed.success).toBe(false);
  expect(parsed.error?.issues[0]?.message).toBe('Use either a body or form fields, not both.');
});
