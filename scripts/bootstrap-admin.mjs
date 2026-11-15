import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { randomUUID } from "node:crypto";
import * as argon2 from "argon2";
import { Pool } from "pg";

const envPath = path.resolve(process.cwd(), ".env");
if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath);
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value?.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const connectionString = requiredEnv("DATABASE_URL");
const email = requiredEnv("BOOTSTRAP_ADMIN_EMAIL").trim().toLowerCase();
const name = requiredEnv("BOOTSTRAP_ADMIN_NAME").trim();
const passwordFile = process.env.BOOTSTRAP_ADMIN_PASSWORD_FILE?.trim();
const directPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD;
if (passwordFile && directPassword?.trim()) {
  throw new Error("Set either BOOTSTRAP_ADMIN_PASSWORD or BOOTSTRAP_ADMIN_PASSWORD_FILE, not both");
}
const password = passwordFile
  ? readFileSync(passwordFile, "utf8").replace(/[\r\n]+$/, "")
  : requiredEnv("BOOTSTRAP_ADMIN_PASSWORD");

if (!password) {
  throw new Error("The administrator password must not be empty");
}

if (!email.includes("@")) {
  throw new Error("BOOTSTRAP_ADMIN_EMAIL must be a valid email address");
}
if (!name) {
  throw new Error("BOOTSTRAP_ADMIN_NAME must not be empty");
}
if (password.length < 12) {
  throw new Error("BOOTSTRAP_ADMIN_PASSWORD must contain at least 12 characters");
}

const pool = new Pool({ connectionString });
const client = await pool.connect();

try {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
    "bootstrap-admin",
  ]);

  const existingUser = await client.query("SELECT id FROM users LIMIT 1");
  if (existingUser.rowCount) {
    throw new Error("Bootstrap is only available when the users table is empty");
  }

  const userId = randomUUID();
  const passwordHash = await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });

  await client.query(
    `INSERT INTO users (id, name, email, role, status)
     VALUES ($1, $2, $3, 'ADMIN', 'ACTIVE')`,
    [userId, name, email]
  );
  await client.query(
    `INSERT INTO accounts (id, account_id, provider_id, user_id, password)
     VALUES ($1, $2, 'credential', $2, $3)`,
    [randomUUID(), userId, passwordHash]
  );

  await client.query("COMMIT");
  process.stdout.write(
    "Initial administrator created. Sign in and enroll two-factor authentication.\n"
  );
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
