import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/creator-membership-plans.spec.ts',
  forbidOnly: true,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    channel: 'chromium',
    trace: 'on-first-retry',
  },
  webServer: {
    command: 'pnpm exec next dev --webpack',
    reuseExistingServer: true,
    timeout: 180_000,
    url: 'http://localhost:3000',
    env: { LUCKREAD_ENABLE_LOCAL_E2E: '1' },
  },
})
