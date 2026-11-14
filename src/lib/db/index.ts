import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import * as relations from "./relations";
import { getRequiredEnv } from "@/lib/config/env";

export const pool = new Pool({
  connectionString: getRequiredEnv("DATABASE_URL"),
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

export const db = drizzle(pool, {
  schema: { ...schema, ...relations },
});

export type DrizzleDb = typeof db;
export type DrizzleTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export * from "./schema";
export * from "./relations";
