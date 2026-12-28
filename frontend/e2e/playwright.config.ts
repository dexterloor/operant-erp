import { defineConfig, devices } from '@playwright/test';
import { OUTPUT, WEB } from './support/stack.ts';

// End-to-end tests against a demo stack that is already running (README, step 7). Nothing here starts, stops or resets it.
// One worker: the tests share one stack and its data. No retries: a test that fails and then passes is a failure.
// Output goes outside the repository. No trace, video, HTML report or text copy of the page: they keep passwords and sessions.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

export default defineConfig({
  testDir: './specs',
  globalSetup: './support/preflight.ts',
  outputDir: OUTPUT,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  // Every failed test starts a new worker, which signs people in again, and sign-ins are limited.
  maxFailures: 10,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: WEB,
    locale: 'en-GB',
    timezoneId: 'Asia/Manila',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    screenshot: 'only-on-failure',
    trace: 'off',
    video: 'off',
  },
});
