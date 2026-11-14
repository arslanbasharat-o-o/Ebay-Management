import { defineConfig } from "vitest/config";
import { existsSync } from "node:fs";
import path from "path";
import process from "node:process";
import { assertIsolatedTestEnvironment } from "./scripts/assert-test-environment.mjs";
import { assertIsolatedTestServices } from "./tests/support/test-isolation";

const testEnvPath = path.resolve(process.cwd(), ".env.test");
if (existsSync(testEnvPath)) {
  process.loadEnvFile(testEnvPath);
}

assertIsolatedTestEnvironment();

const environmentMappings = [
  ["TEST_DATABASE_URL", "DATABASE_URL"],
  ["TEST_REDIS_URL", "REDIS_URL"],
  ["TEST_BETTER_AUTH_SECRET", "BETTER_AUTH_SECRET"],
  ["TEST_BETTER_AUTH_URL", "BETTER_AUTH_URL"],
] as const;

assertIsolatedTestServices(process.env.TEST_DATABASE_URL!, process.env.TEST_REDIS_URL!);

for (const [testName, runtimeName] of environmentMappings) {
  const value = process.env[testName];
  if (!value?.trim()) {
    throw new Error(`Missing required test environment variable: ${testName}`);
  }
  process.env[runtimeName] = value;
}

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    fileParallelism: false,
    include: [
      "tests/unit/**/*.{test,spec}.{ts,tsx}",
      "tests/integration/**/*.{test,spec}.{ts,tsx}",
      "tests/adversarial/**/*.{test,spec}.{ts,tsx}",
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
