import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { assertIsolatedTestEnvironment } from "./scripts/assert-test-environment.mjs";
import { assertIsolatedTestServices } from "./tests/support/test-isolation";

const testEnvPath = path.resolve(process.cwd(), ".env.test");
if (existsSync(testEnvPath)) {
  process.loadEnvFile(testEnvPath);
}

assertIsolatedTestEnvironment();

const configuredBaseURL = process.env.E2E_BASE_URL;
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const testRedisUrl = process.env.TEST_REDIS_URL;
const testAuthSecret = process.env.TEST_BETTER_AUTH_SECRET;

if (!configuredBaseURL || !testDatabaseUrl || !testRedisUrl || !testAuthSecret) {
  throw new Error(
    "E2E_BASE_URL, TEST_DATABASE_URL, TEST_REDIS_URL, and TEST_BETTER_AUTH_SECRET must be configured"
  );
}

assertIsolatedTestServices(testDatabaseUrl, testRedisUrl);

const skipWebServer = Boolean(process.env.SKIP_WEBSERVER);
const appUrl = new URL(configuredBaseURL);
const serverPort = process.env.E2E_PORT || appUrl.port || "3000";
if (!skipWebServer) appUrl.port = serverPort;
const baseURL = appUrl.origin;

// The E2E suite must always use its isolated services, even when production
// variables are present in the shell environment.
process.env.DATABASE_URL = testDatabaseUrl;
process.env.REDIS_URL = testRedisUrl;
process.env.BETTER_AUTH_SECRET = testAuthSecret;
process.env.BETTER_AUTH_URL = baseURL;
process.env.NEXT_PUBLIC_APP_URL = baseURL;

/**
 * eBay Management Platform - Playwright E2E Test Suite Configuration
 */
export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: path.resolve(__dirname, "tests/e2e/global-setup.ts"),
  globalTeardown: path.resolve(__dirname, "tests/e2e/global-teardown.ts"),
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
    baseURL,
    channel: process.env.E2E_BROWSER_CHANNEL,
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
      "x-test-suite": "ebay-rma-e2e",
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
  webServer: skipWebServer
    ? undefined
    : {
        command:
          process.env.WEB_SERVER_COMMAND ||
          (existsSync(path.resolve(__dirname, ".next/standalone/server.js"))
            ? "mkdir -p .next/standalone/.next/static .next/standalone/public && cp -R .next/static/. .next/standalone/.next/static/ && cp -R public/. .next/standalone/public/ && node .next/standalone/server.js"
            : "npm start"),
        url: `${baseURL}/api/health`,
        reuseExistingServer: false,
        timeout: 120 * 1000,
        stdout: "pipe",
        stderr: "pipe",
        env: {
          PORT: serverPort,
          DATABASE_URL: testDatabaseUrl,
          REDIS_URL: testRedisUrl,
          BETTER_AUTH_SECRET: testAuthSecret,
          BETTER_AUTH_URL: baseURL,
          NEXT_PUBLIC_APP_URL: baseURL,
        },
      },
});
