import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const envPath = path.resolve(process.cwd(), ".env");
if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString?.trim()) {
  throw new Error("Missing required environment variable: DATABASE_URL");
}

const pool = new Pool({ connectionString });

try {
  await migrate(drizzle(pool), {
    migrationsFolder: path.resolve(process.cwd(), "drizzle"),
  });
  process.stdout.write("Database migrations are up to date.\n");
} finally {
  await pool.end();
}
