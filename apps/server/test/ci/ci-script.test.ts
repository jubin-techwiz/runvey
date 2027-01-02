import { execFile, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type AuthTestApp, makeAuthApp, setUpOwner } from '../support/auth.ts';

type Agent = ReturnType<typeof request.agent>;

const SCRIPT = fileURLToPath(new URL('../../../../scripts/runvey-ci.sh', import.meta.url));
const hasJq = spawnSync('jq', ['--version']).status === 0;
const realCurl = spawnSync('bash', ['-c', 'command -v curl']).stdout.toString().trim();
if (!hasJq) console.warn('Skipping the pipeline script tests: jq is not installed.');

// The target: /check answers `answer`; /hold waits until release().
let base = '';
let answer = 200;
let release: () => void = () => {};
let held = new Promise<void>((r) => {
  release = r;
});
const target = http.createServer((req, res) => {
  if (req.url === '/hold') {
    held.then(() => res.writeHead(200).end('ok'));
    return;
  }
  res.writeHead(answer).end('ok');
});
beforeAll(async () => {
  await new Promise<void>((r) => target.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
});
afterAll(async () => {
  target.closeAllConnections();
  await new Promise((r) => target.close(r));
});

describe.skipIf(!hasJq)('runvey-ci.sh', () => {
  let t: AuthTestApp;
  let owner: Agent;
  let server: http.Server;
  let url: string;
  let secret: string;
  let dir: string;
  let argLog: string;

  beforeEach(async () => {
    answer = 200;
    held = new Promise<void>((r) => {
      release = r;
    });
    t = await makeAuthApp({ RUNVEY_MAX_CONCURRENT_RUNS: '1' });
    owner = (await setUpOwner(t)).agent;
    server = t.app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    secret = (
      await owner.post('/api/api-tokens').send({ name: 'Pipeline', scope: 'run' }).expect(201)
    ).body.secret;
    // A curl that writes down the arguments it was given, as `ps` would show them.
    dir = mkdtempSync(path.join(tmpdir(), 'runvey-ci-'));
    argLog = path.join(dir, 'curl-args.log');
    const shim = path.join(dir, 'curl');
    writeFileSync(shim, `#!/usr/bin/env bash\necho "$*" >> "${argLog}"\nexec "${realCurl}" "$@"\n`);
    chmodSync(shim, 0o755);
    writeFileSync(argLog, '');
  });
  afterEach(async () => {
    release();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await t.db.close();
  });

  const testCase = async (name: string, p = '/check') =>
    (
      await owner
        .post('/api/test-cases')
        .send({
          name,
          request: { method: 'GET', url: `${base}${p}` },
          assertions: [{ type: 'status', op: 'equals', expected: 200 }],
        })
        .expect(201)
    ).body.id as string;
  const suite = async (name: string, members: string[]) =>
    owner
      .post('/api/suites')
      .send({ name, members: members.map((id) => ({ kind: 'test-case', id })) })
      .expect(201);
  const environment = (name: string) => owner.post('/api/environments').send({ name }).expect(201);

  const run = (args: string[], token = secret) =>
    new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      execFile(
        'bash',
        [SCRIPT, ...args],
        {
          env: {
            PATH: `${dir}:${process.env.PATH ?? ''}`,
            RUNVEY_URL: url,
            RUNVEY_TOKEN: token,
            HOME: dir,
          },
          timeout: 30_000,
        },
        (err, stdout, stderr) => {
          const code = err ? (typeof err.code === 'number' ? err.code : -1) : 0;
          resolve({ code, stdout, stderr });
        },
      );
    });

  it('exits 0 on a pass and writes the JUnit file', async () => {
    await suite('Smoke', [await testCase('Ping')]);
    await environment('Staging');
    const junit = path.join(dir, 'junit.xml');
    const res = await run(['suite', 'Smoke', '--env', 'Staging', '--junit', junit]);
    expect(res.stderr).toBe('');
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('passed');
    expect(readFileSync(junit, 'utf8')).toContain('<testcase');
  });

  it('exits 1 when the tests fail', async () => {
    await suite('Smoke', [await testCase('Ping')]);
    answer = 500;
    const res = await run(['suite', 'Smoke']);
    expect(res.code).toBe(1);
  });

  it('exits 2 on an unknown name or a bad token', async () => {
    await suite('Smoke', [await testCase('Ping')]);
    expect((await run(['suite', 'Nope'])).code).toBe(2);
    const bad = `${['rv', 'pat'].join('_')}_${'q'.repeat(43)}`;
    expect((await run(['suite', 'Smoke'], bad)).code).toBe(2);
    expect((await run(['suite', 'Smoke'], '')).code).toBe(2);
  });

  it('exits 3 when it gives up waiting', async () => {
    await suite('Hold', [await testCase('Hold', '/hold')]);
    await suite('Smoke', [await testCase('Ping')]);
    const first = run(['suite', 'Hold', '--timeout', '1']);
    // The held run takes the only slot before the second one is submitted.
    for (let i = 0; i < 300; i++) {
      const res = await owner.get('/api/runs').query({ status: 'running' });
      if (res.body.total > 0) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    const res = await run(['suite', 'Smoke', '--timeout', '1']);
    expect(res.code).toBe(3);
    expect((await first).code).toBe(3);
  });

  it('never puts the token in curl arguments', async () => {
    await suite('Smoke', [await testCase('Ping')]);
    await run(['suite', 'Smoke']);
    const args = readFileSync(argLog, 'utf8');
    expect(args).toContain('/api/ci/runs');
    expect(args).not.toContain(secret);
  });
});

describe('pipeline script arguments', () => {
  it.each(['--env', '--junit', '--timeout'])('stops with usage when %s has no value', (flag) => {
    const res = spawnSync('bash', [SCRIPT, 'suite', 'Smoke', flag], { timeout: 5_000 });
    expect(res.error).toBeUndefined();
    expect(res.status).toBe(2);
    expect(res.stderr.toString()).toContain(`${flag} needs a value`);
  });
});
