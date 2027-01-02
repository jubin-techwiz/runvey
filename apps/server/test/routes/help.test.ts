import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { article, writeHelp } from '../help/fixture.ts';
import { type AuthTestApp, invitePerson, makeAuthApp, setUpOwner } from '../support/auth.ts';

describe('help routes', () => {
  let t: AuthTestApp;
  let owner: ReturnType<typeof request.agent>;
  const lines: string[] = [];

  beforeAll(async () => {
    const helpDir = writeHelp({
      'articles/tools/broken.md': article({
        id: 'broken',
        title: 'B',
        summary: 'S',
        collection: 'nowhere',
        type: 'how-to',
      }),
    });
    t = await makeAuthApp({ LOG_LEVEL: 'warn' }, undefined, undefined, {
      helpDir,
      logDestination: { write: (line: string) => lines.push(line) },
    });
    owner = (await setUpOwner(t)).agent;
  });

  it('signed-out requests get 401', async () => {
    await request(t.app).get('/api/help').expect(401);
    await request(t.app).get('/api/help/search?q=docker').expect(401);
  });

  it('any signed-in user can read help without a workspace', async () => {
    const member = await invitePerson(t, owner, 'reader');
    const res = await member.agent.get('/api/help').expect(200);
    expect(res.body.articles.map((a: { id: string }) => a.id)).toEqual([
      'install',
      'schedules',
      'base64',
    ]);
    expect(res.body.screens[0]).toEqual({
      route: '/automation',
      tab: null,
      articles: ['schedules'],
    });
    const one = await member.agent.get('/api/help/articles/schedules').expect(200);
    expect(one.body.sections.map((s: { anchor: string }) => s.anchor)).toEqual([
      'create-a-schedule',
      'pick-when-it-runs',
    ]);
  });

  it('an unknown article is 404', async () => {
    const res = await owner.get('/api/help/articles/nope').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('search returns hits with anchors', async () => {
    const res = await owner.get('/api/help/search').query({ q: 'cron expression' }).expect(200);
    expect(res.body.hits[0]).toMatchObject({
      articleId: 'schedules',
      anchor: 'pick-when-it-runs',
      sectionTitle: 'Pick when it runs',
    });
    expect((await owner.get('/api/help/search').expect(200)).body.hits).toEqual([]);
    const long = 'docker '.repeat(100);
    expect(
      (await owner.get('/api/help/search').query({ q: long }).expect(200)).body.hits.length,
    ).toBeGreaterThan(0);
  });

  it("What's new comes from the changelog", async () => {
    const res = await owner.get('/api/help/whats-new').expect(200);
    expect(Array.isArray(res.body.releases)).toBe(true);
    expect(res.body.releases.length).toBeGreaterThan(0);
    expect(res.body.releases[0].features.length).toBeGreaterThan(0);
  });

  it('a broken article is logged and skipped, and the server still starts', async () => {
    const problems = lines
      .map((l) => JSON.parse(l) as { problem?: string })
      .map((l) => l.problem ?? '');
    expect(problems.some((p) => /broken\.md.*collection "nowhere"/.test(p))).toBe(true);
    await owner.get('/api/help/articles/broken').expect(404);
  });
});
