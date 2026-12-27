import { defineConfig } from '@playwright/test';

const PORT = 4100;

export default defineConfig({
  testDir: '.',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  // No device presets: they fake a user agent (Desktop Chrome claims Windows), so the
  // app would expect Ctrl while ControlOrMeta presses Cmd on a Mac host. Plain Chromium
  // reports the host platform, so shortcuts and their labels match on every OS.
  projects: [
    {
      name: 'chromium-desktop',
      use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'chromium-mobile',
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
  webServer: {
    command: `pnpm build && SERVE_WEB=true PORT=${PORT} DATABASE_URL=${process.env.E2E_DATABASE_URL ?? 'pglite:memory'} node apps/server/dist/index.js`,
    cwd: '..',
    url: `http://localhost:${PORT}/api/ready`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
