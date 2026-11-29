import { defineConfig, devices } from '@playwright/test'

const creatorPlansE2eUrl = 'http://localhost:3000/__e2e/creator-membership-plans'
const serverReadyUrl = 'http://localhost:3000/twitter-clone/fonts/chirp-regular-web.woff2'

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
    baseURL: 'http://localhost:3000',
    channel: 'chromium',
    trace: 'on-first-retry',
  },
  webServer: {
    command: 'pnpm exec next dev --webpack',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    url: serverReadyUrl,
    env: { LUCKREAD_ENABLE_LOCAL_E2E: '1' },
  },
})
