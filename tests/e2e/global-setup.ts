import Redis from "ioredis";
import { symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../src/lib/db";
import { users, twoFactorTable, sessions } from "../../src/lib/db/schema";
import { getRequiredEnv } from "../../src/lib/config/env";

const configuredTestUserSchema = z.object({
  email: z.string().email(),
  totpSecret: z.string().min(1),
});

export async function resetTestEnvironment(): Promise<void> {
  const redisUrl = getRequiredEnv("TEST_REDIS_URL");
  const authSecret = getRequiredEnv("TEST_BETTER_AUTH_SECRET");
  const encodedUsers = getRequiredEnv("E2E_TEST_USERS_JSON");
  let configuredUsers: Record<string, z.infer<typeof configuredTestUserSchema>>;

  try {
    configuredUsers = z.record(configuredTestUserSchema).parse(JSON.parse(encodedUsers));
  } catch {
    throw new Error("E2E_TEST_USERS_JSON must contain test users with email and totpSecret fields.");
  }

  const redis = new Redis(redisUrl);
  try {
    await redis.flushdb();
  } finally {
    await redis.quit();
  }

  await db.delete(sessions);
  await db.update(users).set({
    status: "ACTIVE",
    twoFactorEnabled: true,
    sessionVersion: 1,
  });

  const encryptedBackupCodes = await symmetricEncrypt({
    key: authSecret,
    data: JSON.stringify(["11111111", "22222222"]),
  });

  for (const { email, totpSecret } of Object.values(configuredUsers)) {
    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user) {
      throw new Error(`E2E test user ${email} does not exist in TEST_DATABASE_URL.`);
    }

    const secret = await symmetricEncrypt({
      key: authSecret,
      data: `base32:${totpSecret}`,
    });

    await db
      .insert(twoFactorTable)
      .values({
        id: `2fa-${user.id}`,
        userId: user.id,
        secret,
        backupCodes: encryptedBackupCodes,
        verified: true,
        failedVerificationCount: 0,
        lockedUntil: null,
      })
      .onConflictDoUpdate({
        target: twoFactorTable.userId,
        set: {
          secret,
          backupCodes: encryptedBackupCodes,
          verified: true,
          failedVerificationCount: 0,
          lockedUntil: null,
        },
      });
  }
}

export default async function globalSetup(): Promise<void> {
  console.log("[GlobalSetup] Initializing clean test environment...");
  await resetTestEnvironment();
  console.log("[GlobalSetup] Environment ready.");
}

export async function globalTeardown(): Promise<void> {
  console.log("[GlobalTeardown] Restoring clean test environment...");
  await resetTestEnvironment();
  console.log("[GlobalTeardown] Environment restored.");
}
