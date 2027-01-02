import { defineConfig } from '@playwright/test';
import { OWNER_STATE, PORT } from './state.ts';

// Workers load this file again without the command line, so asking for the project by name
// sets E2E_NIGHTLY, which they inherit.
if (process.argv.some((a) => /^(--project=)?nightly$/.test(a))) process.env.E2E_NIGHTLY = '1';
const NIGHTLY = process.env.E2E_NIGHTLY === '1';

export default defineConfig({
  testDir: '.',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  // Builds, then starts a fresh Runvey (PGlite in memory, or Postgres from E2E_DATABASE_URL)
  // and a fixture API. See global-setup.ts.
  globalSetup: './global-setup.ts',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  // No device presets: they fake a user agent (Desktop Chrome claims Windows), so the
  // app would expect Ctrl while ControlOrMeta presses Cmd on a Mac host. Plain Chromium
  // reports the host platform, so shortcuts and their labels match on every OS.
  projects: [
    // The M1 journey runs first on the fresh instance: it creates the owner (only possible
    // once) and leaves a workspace, an environment and an imported API for the other specs.
    {
      name: 'journey',
      testMatch: /m1\.spec\.ts/,
      // A retry would meet an instance that is already set up and fail for a different reason.
      retries: 0,
      use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } },
    },
    // The M2 journey runs next, as that owner: it creates tests and runs, and leaves a test case
    // and its failed run for the page checks. It reads Home's "since your last visit", so no
    // other spec may visit Home while it runs.
    {
      name: 'journey-m2',
      testMatch: /m2\.spec\.ts/,
      dependencies: ['journey'],
      retries: 0,
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
        storageState: OWNER_STATE,
      },
    },
    // The M3a journey runs next: it records a browser flow, runs it and leaves a run with a
    // browser step for the page checks.
    {
      name: 'journey-m3a',
      testMatch: /m3a\.spec\.ts/,
      dependencies: ['journey-m2'],
      retries: 0,
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
        storageState: OWNER_STATE,
      },
    },
    // The M3b journey: edits a workflow on the canvas, restores it from History and re-runs a
    // failed run from its failed step, leaving that workflow and the resumed run for page checks.
    {
      name: 'journey-m3b',
      testMatch: /m3b\.spec\.ts/,
      dependencies: ['journey-m3a'],
      retries: 0,
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
        storageState: OWNER_STATE,
      },
    },
    // The M4a journey: an alert channel, a schedule run now, and a CI run with an API token,
    // leaving the schedule for the page checks.
    {
      name: 'journey-m4a',
      testMatch: /m4a\.spec\.ts/,
      dependencies: ['journey-m3b'],
      retries: 0,
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
        storageState: OWNER_STATE,
      },
    },
    // The M4a.5 journey: one environment reaching two services and a web app, a duplicate with a
    // dead URL, and the gap warning; it leaves the suite and Staging for the page checks.
    {
      name: 'journey-m4a5',
      testMatch: /m4a5\.spec\.ts/,
      dependencies: ['journey-m4a'],
      retries: 0,
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
        storageState: OWNER_STATE,
      },
    },
    // The M4b journey: the fake AI provider explains the schedule's failed run and fixes a broken
    // selector, and the ✦ panel answers about the run; it leaves that run for the page checks.
    {
      name: 'journey-m4b',
      testMatch: /m4b\.spec\.ts/,
      dependencies: ['journey-m4a5'],
      retries: 0,
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
        storageState: OWNER_STATE,
      },
    },
    // The M4c journey: help for the page, Ask AI answered by the fake provider, and one job in
    // each of the seven ⌘K tools. It leaves nothing the page checks need.
    {
      name: 'journey-m4c',
      testMatch: /m4c\.spec\.ts/,
      dependencies: ['journey-m4b'],
      retries: 0,
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
        storageState: OWNER_STATE,
      },
    },
    {
      name: 'chromium-desktop',
      testIgnore: [/m(1|2|3a|3b|4a|4a5|4b|4c)\.spec\.ts/, /nightly\//],
      dependencies: ['journey-m4c'],
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
        storageState: OWNER_STATE,
      },
    },
    {
      name: 'chromium-mobile',
      testIgnore: [/m(1|2|3a|3b|4a|4a5|4b|4c)\.spec\.ts/, /nightly\//],
      dependencies: ['journey-m4c'],
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        storageState: OWNER_STATE,
      },
    },
    // Real time, so nightly only (spec §8): a schedule fires on its own and alerts once. Listed
    // only when asked for (`--project=nightly`, or E2E_NIGHTLY=1), so PR runs never wait for it.
    ...(NIGHTLY
      ? [
          {
            name: 'nightly',
            testMatch: /nightly\/.*\.spec\.ts/,
            dependencies: ['journey-m2'],
            retries: 0,
            use: {
              browserName: 'chromium' as const,
              viewport: { width: 1280, height: 800 },
              storageState: OWNER_STATE,
            },
          },
        ]
      : []),
  ],
});
