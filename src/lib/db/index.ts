import { drizzle } from "drizzle-orm/node-postgres";
import { DatabaseError, Pool } from "pg";
import * as schema from "./schema";
import * as relations from "./relations";
import { getRequiredEnv } from "@/lib/config/env";

export const pool = new Pool({
  connectionString: getRequiredEnv("DATABASE_URL"),
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on("error", (error) => {
  console.warn("[Database] Idle connection ended unexpectedly:", error);
});

export const db = drizzle(pool, {
  schema: { ...schema, ...relations },
});

export type DrizzleDb = typeof db;
export type DrizzleTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function isUniqueViolation(error: unknown): boolean {
  const cause = error instanceof Error && error.cause instanceof DatabaseError
    ? error.cause
    : error;
  return cause instanceof DatabaseError && cause.code === "23505";
}

export * from "./schema";
export * from "./relations";
