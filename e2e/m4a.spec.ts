import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { qaApi } from './fixtures/runvey-api.ts';
import { startWebhookReceiver } from './fixtures/webhook-receiver.ts';
import { expect, expectNoSeriousA11yViolations, THEMES, test, watchCsp } from './fixtures.ts';
import { PORT, writeState } from './state.ts';

// The M4a journey (spec §10), as the owner, on the instance the earlier journeys left (workspace
// QA, environment Local on the fixture API): an alert channel with a test message, a schedule run
// now, and a CI pipeline that runs a suite with an API token, until the token is revoked.

test.setTimeout(240_000);

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'runvey-ci.sh');

async function checkBothThemes(page: Page) {
  for (const theme of THEMES) {
    await page.evaluate((t) => window.localStorage.setItem('runvey.theme', t), theme);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  }
}

// Runs the CI script the way a pipeline would: the token only in the environment.
function runScript(token: string, args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile(
      'bash',
      [SCRIPT, ...args],
      {
        env: {
          PATH: process.env.PATH ?? '',
          RUNVEY_URL: `http://localhost:${PORT}`,
          RUNVEY_TOKEN: token,
        },
        timeout: 120_000,
      },
      (err, stdout, stderr) =>
        resolve({
          code: err ? (typeof err.code === 'number' ? err.code : 99) : 0,
          out: stdout + stderr,
        }),
    );
  });
}

test('alert channel, a schedule run now, and a CI run with an API token', async ({
  page,
  request,
}) => {
  const csp = watchCsp(page);
  const main = page.getByRole('main');
  const receiver = await startWebhookReceiver();
  try {
    // 0. A suite to run: one test of GET /pets, which passes on the fixture API.
    const { call } = await qaApi(request);
    const apis = await call<{ apis: Array<{ id: string; method: string; path: string }> }>(
      'GET',
      '/apis',
    );
    const listPets = apis.apis.find((a) => a.method === 'GET' && a.path === '/pets');
    if (!listPets) throw new Error('The M1 journey should have imported GET /pets.');
    const created = await call<{ tests: Array<{ id: string }> }>('POST', '/tests/from-apis', {
      apiIds: [listPets.id],
    });
    const members = created.tests.map((t) => ({ kind: 'test-case', id: t.id }));
    const suite = await call<{ id: string; name: string }>('POST', '/suites', {
      name: 'Morning smoke',
      members,
    });

    // 1. Automation → Alerts → Add channel: a webhook to the local receiver. Send test arrives.
    await page.goto('/automation?tab=alerts');
    await expect(page.getByRole('heading', { level: 1, name: 'Automation' })).toBeVisible();
    await main.getByRole('button', { name: 'Add channel' }).first().click();
    const add = page.getByRole('dialog', { name: 'Add a channel' });
    await add.getByRole('radio', { name: 'Webhook' }).check();
    await add.getByRole('textbox', { name: 'Name' }).fill('Team receiver');
    await add.getByLabel('Webhook URL').fill(receiver.url);
    await add.getByRole('button', { name: 'Save channel' }).click();
    await expect(add).toBeHidden();
    await expect(main.getByText('127.0.0.1', { exact: false })).toBeVisible();
    await main.getByRole('button', { name: 'Edit Team receiver' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit Team receiver' });
    await edit.getByRole('button', { name: 'Send test' }).click();
    await expect(edit.getByRole('status')).toHaveText('Test message sent.');
    expect(receiver.received.map((r) => r.event)).toEqual(['test']);
    await edit.getByRole('button', { name: 'Cancel' }).click();
    await checkBothThemes(page);

    // 2. A schedule for the suite, weekdays at 09:00 on Local, alerting the channel. Run now:
    //    the run is Scheduled · Morning smoke in Runs and in the schedule's history.
    await main.getByRole('tab', { name: 'Schedules' }).click();
    await main.getByRole('link', { name: 'New schedule' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'New schedule' })).toBeVisible();
    await main.getByRole('textbox', { name: 'Name' }).fill('Morning smoke');
    await main.getByRole('combobox', { name: 'Suite' }).selectOption({ label: suite.name });
    await main.getByRole('combobox', { name: 'Environment' }).selectOption({ label: 'Local' });
    await main.getByRole('radio', { name: 'Weekdays at 09:00' }).check();
    await expect(
      main.getByRole('region', { name: 'Next 5 runs' }).getByRole('listitem'),
    ).toHaveCount(5);
    await main.getByRole('checkbox', { name: /Team receiver/ }).check();
    await main.getByRole('button', { name: 'Save schedule' }).click();
    await expect(page.getByText(/^Saved\. The first run is/)).toBeVisible();
    await main.getByRole('link', { name: 'Morning smoke' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Morning smoke' })).toBeVisible();
    const scheduleId = new URL(page.url()).pathname.split('/').pop() as string;
    writeState({ scheduleId });
    await main.getByRole('button', { name: 'Run now' }).click();
    await expect(page.getByText(/It's labelled Scheduled · Morning smoke/)).toBeVisible();
    const history = main.getByRole('table', { name: 'History' });
    await expect(async () => {
      await page.reload();
      await expect(history.getByRole('link', { name: /^Run #/ })).toHaveCount(1);
      await expect(history).toContainText('Passed');
    }).toPass({ timeout: 60_000 });
    await expect(history).toContainText('None: Run now never alerts');
    await checkBothThemes(page);
    await page.goto('/runs?trigger=schedule');
    await expect(
      main.getByRole('link', { name: 'Scheduled · Morning smoke' }).first(),
    ).toBeVisible();

    // 3. CI → Create token (scope Run). Copy it from the shown-once state; the script runs the
    //    suite with it and writes JUnit with one test per member.
    await page.goto('/automation?tab=ci');
    await main.getByRole('button', { name: 'Create token' }).click();
    const create = page.getByRole('dialog', { name: 'Create a token' });
    await create.getByRole('textbox', { name: 'Name' }).fill('Journey pipeline');
    await create.getByRole('button', { name: 'Create token' }).click();
    const shown = page.getByRole('dialog', { name: 'Token for Journey pipeline' });
    const secret = ((await shown.locator('code').first().textContent()) ?? '').trim();
    expect(secret.startsWith(['rv', 'pat'].join('_'))).toBe(true);
    await shown.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText(secret)).toHaveCount(0);
    await checkBothThemes(page);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runvey-ci-'));
    const junit = path.join(dir, 'junit.xml');
    const ok = await runScript(secret, ['suite', suite.name, '--env', 'Local', '--junit', junit]);
    expect(ok.code, ok.out).toBe(0);
    const xml = fs.readFileSync(junit, 'utf8');
    expect(/<testsuites[^>]*\stests="(\d+)"/.exec(xml)?.[1]).toBe(String(members.length));
    await page.goto('/runs?trigger=ci');
    await expect(main.getByText('CI · Journey pipeline').first()).toBeVisible();

    // 4. Revoke the token: the next pipeline run can't start (exit 2).
    await page.goto('/automation?tab=ci');
    await main.getByRole('button', { name: 'Revoke Journey pipeline' }).click();
    await page
      .getByRole('alertdialog', { name: 'Revoke Journey pipeline?' })
      .getByRole('button', { name: 'Revoke token' })
      .click();
    await expect(main.getByText('Journey pipeline')).toHaveCount(0);
    const refused = await runScript(secret, ['suite', suite.name, '--env', 'Local']);
    expect(refused.code, refused.out).toBe(2);
    fs.rmSync(dir, { recursive: true, force: true });
  } finally {
    await receiver.close();
  }
  expect(csp).toEqual([]);
});
