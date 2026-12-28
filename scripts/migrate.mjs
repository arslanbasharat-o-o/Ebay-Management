import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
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

const source = path.resolve(process.cwd(), "drizzle");
const journal = JSON.parse(await readFile(path.join(source, "meta/_journal.json"), "utf8"));
const staging = await mkdtemp(path.join(os.tmpdir(), "ebay-migrations-"));
const pool = new Pool({ connectionString });

try {
  await mkdir(path.join(staging, "meta"));
  const db = drizzle(pool);
  // PostgreSQL must commit a newly added enum value before a later migration uses it.
  for (const entry of journal.entries) {
    await copyFile(path.join(source, `${entry.tag}.sql`), path.join(staging, `${entry.tag}.sql`));
    await writeFile(
      path.join(staging, "meta/_journal.json"),
      JSON.stringify({ ...journal, entries: [entry] }),
    );
    await migrate(db, { migrationsFolder: staging });
  }
  process.stdout.write("Database migrations are up to date.\n");
} finally {
  await pool.end();
  await rm(staging, { recursive: true, force: true });
}
