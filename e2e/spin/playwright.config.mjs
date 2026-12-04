import { defineConfig } from '@playwright/test';

const baseURL = process.env.SPIN_BASE_URL || 'http://127.0.0.1:3001';
const remote = Boolean(process.env.SPIN_BASE_URL);

export default defineConfig({
  testDir: '.',
  timeout: 60_000,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  // Local: boot Spin. Remote (post-deploy CI): hit SPIN_BASE_URL as-is.
  ...(remote
    ? {}
    : {
        webServer: {
          command: 'spin build && spin up --listen 127.0.0.1:3001',
          url: 'http://127.0.0.1:3001/static/config.json',
          reuseExistingServer: !process.env.CI,
          timeout: 600_000,
          cwd: new URL('../..', import.meta.url).pathname,
        },
      }),
});
