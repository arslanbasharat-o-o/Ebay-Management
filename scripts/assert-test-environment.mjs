import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseEnv } from "node:util";

function readEnvFile(fileName) {
  const filePath = path.resolve(process.cwd(), fileName);
  return existsSync(filePath) ? parseEnv(readFileSync(filePath, "utf8")) : {};
}

function parseUrl(value, variableName) {
  try {
    return new URL(value);
  } catch {
    throw new Error(`${variableName} must be a valid URL.`);
  }
}

function sameDatabase(first, second) {
  return (
    first.hostname.toLowerCase() === second.hostname.toLowerCase() &&
    (first.port || "5432") === (second.port || "5432") &&
    decodeURIComponent(first.pathname) === decodeURIComponent(second.pathname)
  );
}

function sameRedisDatabase(first, second) {
  return (
    first.hostname.toLowerCase() === second.hostname.toLowerCase() &&
    (first.port || "6379") === (second.port || "6379") &&
    decodeURIComponent(first.pathname || "/0") === decodeURIComponent(second.pathname || "/0")
  );
}

export function assertIsolatedTestEnvironment() {
  const appEnv = readEnvFile(".env");
  const testEnv = readEnvFile(".env.test");
  const testDatabaseValue = process.env.TEST_DATABASE_URL || testEnv.TEST_DATABASE_URL;
  const testRedisValue = process.env.TEST_REDIS_URL || testEnv.TEST_REDIS_URL;

  if (!testDatabaseValue || !testRedisValue) {
    throw new Error("TEST_DATABASE_URL and TEST_REDIS_URL must be configured in .env.test.");
  }

  const testDatabase = parseUrl(testDatabaseValue, "TEST_DATABASE_URL");
  const databaseName = decodeURIComponent(testDatabase.pathname.replace(/^\/+/, ""));
  if (!/test/i.test(databaseName)) {
    throw new Error("TEST_DATABASE_URL must target a database whose name includes 'test'.");
  }

  const appDatabaseValues = [appEnv.DATABASE_URL, process.env.DATABASE_URL].filter(
    (value) => value && value !== testDatabaseValue
  );
  for (const appDatabaseValue of appDatabaseValues) {
    const appDatabase = parseUrl(appDatabaseValue, "DATABASE_URL");
    if (sameDatabase(appDatabase, testDatabase)) {
      throw new Error("TEST_DATABASE_URL points to the application database. Tests were stopped.");
    }
  }

  const testRedis = parseUrl(testRedisValue, "TEST_REDIS_URL");
  const appRedisValues = [appEnv.REDIS_URL, process.env.REDIS_URL].filter(
    (value) => value && value !== testRedisValue
  );
  for (const appRedisValue of appRedisValues) {
    const appRedis = parseUrl(appRedisValue, "REDIS_URL");
    if (sameRedisDatabase(appRedis, testRedis)) {
      throw new Error("TEST_REDIS_URL points to the application Redis database. Tests were stopped.");
    }
  }
}
