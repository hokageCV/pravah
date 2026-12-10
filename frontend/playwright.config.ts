import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  retries: 0,
  timeout: 30_000,
  reporter: 'list',
  outputDir: './test-results',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:3001',
    timezoneId: 'UTC',
    ...(process.env.PRAVAH_E2E_SLOW_MO
      ? { launchOptions: { slowMo: Number(process.env.PRAVAH_E2E_SLOW_MO) } }
      : {}),
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
