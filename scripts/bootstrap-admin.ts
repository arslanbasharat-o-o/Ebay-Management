import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { randomUUID } from "node:crypto";

const envPath = path.resolve(process.cwd(), ".env");
if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  try {
    process.loadEnvFile(envPath);
  } catch {
    // Ignore error if env file could not be parsed; environment variables may already be set
  }
}

async function bootstrapAdmin(): Promise<void> {
  const { getRequiredEnv } = await import("@/lib/config/env");
  const { hashPassword } = await import("@/lib/auth/password");
  const { db, pool } = await import("@/lib/db");
  const { accounts, users } = await import("@/lib/db/schema");

  const email = getRequiredEnv("BOOTSTRAP_ADMIN_EMAIL").trim().toLowerCase();
  const name = getRequiredEnv("BOOTSTRAP_ADMIN_NAME").trim();
  const password = getRequiredEnv("BOOTSTRAP_ADMIN_PASSWORD");

  if (!email.includes("@")) {
    throw new Error("BOOTSTRAP_ADMIN_EMAIL must be a valid email address");
  }
  if (!name) {
    throw new Error("BOOTSTRAP_ADMIN_NAME must not be empty");
  }
  if (password.length < 12) {
    throw new Error("BOOTSTRAP_ADMIN_PASSWORD must contain at least 12 characters");
  }

  try {
    await db.transaction(async (tx) => {
      const [existingUser] = await tx.select({ id: users.id }).from(users).limit(1);
      if (existingUser) {
        throw new Error("Bootstrap is only available when the users table is empty");
      }

      const userId = randomUUID();
      const passwordHash = await hashPassword(password);

      await tx.insert(users).values({
        id: userId,
        name,
        email,
        role: "SUPER_ADMIN",
        status: "ACTIVE",
      });
      await tx.insert(accounts).values({
        id: randomUUID(),
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
      });
    });

    console.log("Initial administrator created. Sign in and enroll two-factor authentication.");
  } finally {
    await pool.end();
  }
}

bootstrapAdmin().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
