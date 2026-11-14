import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

function readEnvFileValue(file: string, name: string): string | undefined {
  if (!existsSync(file)) return undefined;

  const prefix = `${name}=`;
  const line = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .find((entry) => entry.trimStart().startsWith(prefix));
  if (!line) return undefined;

  const value = line.slice(line.indexOf("=") + 1).trim();
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1);
  }
  return value || undefined;
}

function databaseTarget(connectionString: string): string {
  const url = new URL(connectionString);
  const hostname = normalizeHost(url.hostname);
  return `postgres://${hostname}:${url.port || "5432"}/${decodeURIComponent(url.pathname.slice(1))}`;
}

function redisTarget(connectionString: string): string {
  const url = new URL(connectionString);
  const hostname = normalizeHost(url.hostname);
  return `${hostname}:${url.port || "6379"}/${url.pathname.slice(1) || "0"}`;
}

function normalizeHost(hostname: string): string {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return ["localhost", "127.0.0.1", "::1"].includes(normalized) ? "loopback" : normalized;
}

export function assertIsolatedTestServices(testDatabaseUrl: string, testRedisUrl: string): void {
  const testDatabase = new URL(testDatabaseUrl);
  const databaseName = decodeURIComponent(testDatabase.pathname.slice(1));
  if (!databaseName.toLowerCase().includes("test")) {
    throw new Error("TEST_DATABASE_URL must use a dedicated database whose name contains 'test'.");
  }

  const envPath = path.resolve(process.cwd(), ".env");
  const configuredAppDatabaseUrl = readEnvFileValue(envPath, "DATABASE_URL");
  const runtimeDatabaseUrl = process.env.DATABASE_URL;
  const testDatabaseTarget = databaseTarget(testDatabaseUrl);
  const runtimeDatabaseWasRemappedToTest =
    runtimeDatabaseUrl &&
    databaseTarget(runtimeDatabaseUrl) === testDatabaseTarget &&
    (!configuredAppDatabaseUrl || databaseTarget(configuredAppDatabaseUrl) !== testDatabaseTarget);
  const appDatabaseUrls = [
    configuredAppDatabaseUrl,
    runtimeDatabaseWasRemappedToTest ? undefined : runtimeDatabaseUrl,
  ].filter((value): value is string => Boolean(value));
  if (appDatabaseUrls.some((appDatabaseUrl) => testDatabaseTarget === databaseTarget(appDatabaseUrl))) {
    throw new Error("TEST_DATABASE_URL points to the application database; tests were stopped to protect app data.");
  }

  const configuredAppRedisUrl = readEnvFileValue(envPath, "REDIS_URL");
  const runtimeRedisUrl = process.env.REDIS_URL;
  const testRedisTarget = redisTarget(testRedisUrl);
  const runtimeRedisWasRemappedToTest =
    runtimeRedisUrl &&
    redisTarget(runtimeRedisUrl) === testRedisTarget &&
    (!configuredAppRedisUrl || redisTarget(configuredAppRedisUrl) !== testRedisTarget);
  const appRedisUrls = [
    configuredAppRedisUrl,
    runtimeRedisWasRemappedToTest ? undefined : runtimeRedisUrl,
  ].filter((value): value is string => Boolean(value));
  if (appRedisUrls.some((appRedisUrl) => testRedisTarget === redisTarget(appRedisUrl))) {
    throw new Error("TEST_REDIS_URL points to the application Redis database; tests were stopped to protect app state.");
  }
}
