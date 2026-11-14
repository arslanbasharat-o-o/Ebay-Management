import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import * as relations from "./relations";

const connectionString =
  process.env.DATABASE_URL ||
  "postgresql://txparts_admin:txparts_secure_pass@localhost:5432/txparts_db";

export const pool = new Pool({
  connectionString,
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
