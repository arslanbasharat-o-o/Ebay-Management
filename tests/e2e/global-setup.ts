import Redis from "ioredis";
import { randomUUID } from "node:crypto";
import { symmetricEncrypt } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../src/lib/db";
import {
  accounts,
  ebayAccounts,
  sessions,
  twoFactorTable,
  users,
  userEbayAccountAssignments,
  userWarehouseLocationAssignments,
  warehouseLocations,
} from "../../src/lib/db/schema";
import { getRequiredEnv } from "../../src/lib/config/env";
import { hashPassword } from "../../src/lib/auth/password";
import { assertIsolatedTestEnvironment } from "../../scripts/assert-test-environment.mjs";

const roles = ["ADMIN", "MANAGER", "EBAY_STAFF", "WAREHOUSE_STAFF", "VIEW_ONLY"] as const;
const testUserSchema = z.object({
  role: z.enum(roles),
  email: z.string().email(),
  password: z.string().min(12),
  totpSecret: z.string().min(16),
  assignedAccounts: z.array(z.string().uuid()).optional(),
  assignedLocation: z.string().uuid().optional(),
  unassignedAccountId: z.string().uuid().optional(),
  name: z.string().min(1),
});
const testUsersSchema = z.record(z.enum(roles), testUserSchema);

async function ensureTestFixtures(): Promise<void> {
  const encodedUsers = getRequiredEnv("E2E_TEST_USERS_JSON");
  const configuredUsers = testUsersSchema.parse(JSON.parse(encodedUsers));
  const configuredRoles = Object.keys(configuredUsers);
  if (roles.some((role) => !configuredRoles.includes(role))) {
    throw new Error("E2E_TEST_USERS_JSON must define all five current role personas.");
  }

  const accountIds = new Set<string>();
  for (const user of Object.values(configuredUsers)) {
    for (const accountId of user.assignedAccounts ?? []) accountIds.add(accountId);
    if (user.unassignedAccountId) accountIds.add(user.unassignedAccountId);
  }

  let accountNumber = 0;
  for (const accountId of accountIds) {
    accountNumber += 1;
    await db
      .insert(ebayAccounts)
      .values({
        id: accountId,
        accountName: `E2E Account ${accountNumber}`,
        accountCode: `E2E-ACCOUNT-${String(accountNumber).padStart(2, "0")}`,
        sellerUsername: `e2e-seller-${String(accountNumber).padStart(2, "0")}`,
      })
      .onConflictDoNothing();
  }

  const locationIds = new Set(
    Object.values(configuredUsers)
      .map((user) => user.assignedLocation)
      .filter((locationId): locationId is string => Boolean(locationId))
  );
  let locationNumber = 0;
  for (const locationId of locationIds) {
    locationNumber += 1;
    await db
      .insert(warehouseLocations)
      .values({
        id: locationId,
        code: `E2E-LOCATION-${String(locationNumber).padStart(2, "0")}`,
        name: `E2E Location ${locationNumber}`,
        zone: "RECEIVING",
        locationType: "RECEIVING",
        barcode: `E2E-LOCATION-BARCODE-${String(locationNumber).padStart(2, "0")}`,
      })
      .onConflictDoNothing();
  }

  const userIds: Partial<Record<(typeof roles)[number], string>> = {};
  for (const role of roles) {
    const user = configuredUsers[role];
    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, user.email))
      .limit(1);

    const userId = existingUser?.id ?? randomUUID();
    userIds[role] = userId;
    await db
      .insert(users)
      .values({
        id: userId,
        name: user.name,
        email: user.email,
        emailVerified: true,
        role,
        roles: [role],
        status: "ACTIVE",
        twoFactorEnabled: true,
        sessionVersion: 1,
      })
      .onConflictDoUpdate({
        target: users.email,
        set: {
          name: user.name,
          emailVerified: true,
          role,
          roles: [role],
          status: "ACTIVE",
          twoFactorEnabled: true,
          sessionVersion: 1,
        },
      });

    const passwordHash = await hashPassword(user.password);
    const [credentialAccount] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.providerId, "credential")))
      .limit(1);
    if (credentialAccount) {
      await db
        .update(accounts)
        .set({ password: passwordHash })
        .where(eq(accounts.id, credentialAccount.id));
    } else {
      await db.insert(accounts).values({
        id: randomUUID(),
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
      });
    }
  }

  const assignedBy = userIds.ADMIN;
  if (!assignedBy) throw new Error("The test Admin persona was not created.");
  for (const role of roles) {
    const user = configuredUsers[role];
    const userId = userIds[role];
    if (!userId) throw new Error(`The ${role} test persona was not created.`);

    for (const ebayAccountId of user.assignedAccounts ?? []) {
      await db
        .insert(userEbayAccountAssignments)
        .values({ userId, ebayAccountId, assignedBy })
        .onConflictDoNothing();
    }

    if (user.assignedLocation) {
      await db
        .insert(userWarehouseLocationAssignments)
        .values({ userId, warehouseLocationId: user.assignedLocation, assignedBy })
        .onConflictDoNothing();
    }
  }
}

const configuredTestUserSchema = z.object({
  email: z.string().email(),
  totpSecret: z.string().min(1),
});

export async function resetTestEnvironment(): Promise<void> {
  assertIsolatedTestEnvironment();
  const redisUrl = getRequiredEnv("TEST_REDIS_URL");
  const authSecret = getRequiredEnv("TEST_BETTER_AUTH_SECRET");
  const encodedUsers = getRequiredEnv("E2E_TEST_USERS_JSON");
  let configuredUsers: Record<string, z.infer<typeof configuredTestUserSchema>>;

  try {
    configuredUsers = z.record(z.string(), configuredTestUserSchema).parse(JSON.parse(encodedUsers));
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
  await ensureTestFixtures();
  await resetTestEnvironment();
  console.log("[GlobalSetup] Environment ready.");
}

export async function globalTeardown(): Promise<void> {
  console.log("[GlobalTeardown] Restoring clean test environment...");
  await resetTestEnvironment();
  console.log("[GlobalTeardown] Environment restored.");
}
