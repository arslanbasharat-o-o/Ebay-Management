import { describe, it, expect, vi, beforeEach } from "vitest";
import { validateAndTouchSession, resetUserMfa } from "@/lib/auth/session-guard";

const dbUsers = new Map<string, any>();
const dbSessions = new Map<string, any>();
const dbTwoFactors = new Map<string, any>();

vi.mock("@/lib/redis", () => ({
  redis: {
    get: vi.fn(async () => null),
    incr: vi.fn(async () => 1),
    hgetall: vi.fn(async () => null),
    hset: vi.fn(async () => {}),
    expire: vi.fn(async () => {}),
    del: vi.fn(async () => 1),
    smembers: vi.fn(async () => []),
    sadd: vi.fn(async () => {}),
    srem: vi.fn(async () => {}),
  },
}));

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      sessions: {
        findFirst: vi.fn(async ({ where }: any) => {
          for (const s of dbSessions.values()) {
            const user = dbUsers.get(s.userId);
            return { ...s, user };
          }
          return null;
        }),
      },
    },
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(async () => []),
      })),
    })),
    delete: vi.fn((table: any) => ({
      where: vi.fn(async () => {
        // Mock deletion of twoFactorTable
        dbTwoFactors.clear();
        return { rowCount: 1 };
      }),
    })),
    update: vi.fn((table: any) => ({
      set: vi.fn((values: any) => ({
        where: vi.fn(async () => {
          for (const [id, u] of dbUsers.entries()) {
            if (values.twoFactorEnabled !== undefined) {
              u.twoFactorEnabled = values.twoFactorEnabled;
            }
            if (values.status) u.status = values.status;
          }
          return { rowCount: 1 };
        }),
      })),
    })),
  },
}));

describe("Adversarial Stress Test: Mandatory TOTP 2FA Enforcement & MFA Reset Bypass", () => {
  const userId = "user-mfa-target-123";
  const tokenAfterReset = "session-token-after-mfa-reset";

  beforeEach(() => {
    dbUsers.clear();
    dbSessions.clear();
    dbTwoFactors.clear();

    // User initially has 2FA enabled
    dbUsers.set(userId, {
      id: userId,
      email: "engineer@txparts.internal",
      role: "SHIPPING_OPERATOR",
      status: "ACTIVE",
      sessionVersion: 1,
      twoFactorEnabled: true,
    });
    dbTwoFactors.set(userId, {
      userId,
      secret: "JBSWY3DPEHPK3PXP",
      backupCodes: "[]",
    });
  });

  it("ADVERSARIAL-MFA-01: After resetUserMfa, user can access system with password-only session (mandatory 2FA bypassed)", async () => {
    // 1. Admin resets user MFA
    await resetUserMfa(userId, "admin-actor-01");

    // Verify 2FA is removed in DB
    const userInDb = dbUsers.get(userId);
    expect(userInDb.twoFactorEnabled).toBe(false);
    expect(dbTwoFactors.size).toBe(0);

    // 2. User logs in with password. A new session is issued in DB.
    dbSessions.set(tokenAfterReset, {
      id: "sess-after-reset",
      token: tokenAfterReset,
      userId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // 3. User attempts to access system endpoints with validateAndTouchSession
    // 2FA is optional/skippable: password-only session is valid and reflects twoFactorVerified: false
    const validated = await validateAndTouchSession(tokenAfterReset);

    expect(validated).not.toBeNull();
    expect(validated?.twoFactorVerified).toBe(false);
  });
});
