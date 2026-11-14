import { defineConfig, devices } from "@playwright/test";

/**
 * TX Parts Enterprise Platform - Playwright E2E Test Suite Configuration
 * Follows TEST_INFRA.md specification for 4-tier requirement-driven verification.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  /* Maximum time one test can run for */
  timeout: 60 * 1000,
  expect: {
    /* Maximum time expect() should wait for condition to be met */
    timeout: 10 * 1000,
  },
  /* Run tests in files in parallel */
  fullyParallel: false,
  /* Fail the build on CI if you accidentally left test.only in the source code */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI to maintain clean database isolation */
  workers: process.env.CI ? 1 : 2,
  /* Reporter to use */
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
    ["junit", { outputFile: "test-results/junit-report.xml" }],
  ],
  /* Shared settings for all the projects below */
  use: {
    /* Base URL to use in actions like `await page.goto('/')` */
    baseURL: process.env.BASE_URL || "http://localhost:3000",
    /* Collect trace when retrying the failed test */
    trace: "on-first-retry",
    /* Capture screenshot after each test failure */
    screenshot: "only-on-failure",
    /* Record video on failure */
    video: "retain-on-failure",
    /* Extended network timeout */
    actionTimeout: 15 * 1000,
    navigationTimeout: 30 * 1000,
    /* Extra HTTP headers */
    extraHTTPHeaders: {
      "x-test-suite": "tx-parts-e2e",
    },
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],

  /* Run local dev server before starting the tests if not already running */
  webServer: process.env.SKIP_WEBSERVER
    ? undefined
    : {
        command: process.env.WEB_SERVER_COMMAND || "npx pnpm start",
        url: (process.env.BASE_URL || "http://localhost:3000") + "/api/health",
        reuseExistingServer: !process.env.CI,
        timeout: 120 * 1000,
        stdout: "pipe",
        stderr: "pipe",
      },
});
